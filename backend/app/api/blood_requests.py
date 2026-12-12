
from datetime import datetime, timedelta, timezone
from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Query,
    status
)
from sqlalchemy.orm import Session

from app.db.database import get_db

from app.models.blood_request import BloodRequest
from app.models.user import User
from app.models.donor_match import DonorMatch
from app.models.donation_participation import DonationParticipation
from app.models.donor_profile import DonorProfile
from app.models.notification import Notification

from app.schemas.blood_request import (
    BloodRequestCreate,
    BloodRequestResponse,
    BloodRequestStatusUpdate,
    DonorMatchResponse
)

from app.core.dependencies import get_verified_user

from app.services.location_service import geocode_location
from app.services.matching_service import (
    find_compatible_donors
)

from app.services.notification_service import (
    create_requester_match_notification,
    create_blood_match_notification,
)
from app.services.lifecycle_service import (
    create_participations_for_request
)


router = APIRouter(
    prefix="/api/requests",
    tags=["Emergency Blood Requests"]
)


# --------------------------------------------------
# FIND DONORS AND CREATE NOTIFICATIONS
# --------------------------------------------------

def expire_request_if_needed(db: Session, blood_request: BloodRequest) -> bool:
    expires_at = blood_request.expires_at
    if expires_at is not None and expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if (
        blood_request.status in ("open", "matched")
        and expires_at is not None
        and expires_at <= datetime.now(timezone.utc)
    ):
        blood_request.status = "cancelled"
        blood_request.cancellation_reason = "Request expired automatically"
        blood_request.updated_at = datetime.now(timezone.utc)
        db.query(DonationParticipation).filter(
            DonationParticipation.request_id == blood_request.id,
            DonationParticipation.status == "PENDING",
        ).update({
            DonationParticipation.status: "EXPIRED",
            DonationParticipation.expired_at: datetime.now(timezone.utc),
        })
        return True
    return False


def process_request_matches(
    db: Session,
    blood_request: BloodRequest,
    radius_km: int = 25
):
    matches = find_compatible_donors(
        db=db,
        blood_request=blood_request,
        radius_km=radius_km
    )

    # Ensure eligible non-deferred donors receive participations & match notifications
    create_participations_for_request(
        db=db,
        blood_request=blood_request,
        radius_km=radius_km
    )

    for match in matches:
        donor_id = match["donor_id"]
        distance = match["distance_km"]

        # Save a donor match only when distance is known.
        if distance is not None:

            existing_match = db.query(DonorMatch).filter(
                DonorMatch.request_id == blood_request.id,
                DonorMatch.donor_id == donor_id
            ).first()

            if existing_match:
                existing_match.distance_km = distance

            else:
                db.add(
                    DonorMatch(
                        request_id=blood_request.id,
                        donor_id=donor_id,
                        distance_km=distance,
                        status="pending"
                    )
                )

    matched_donor_ids = {match["donor_id"] for match in matches}
    matched_users = {
        row[0] for row in db.query(DonorProfile.user_id)
        .filter(DonorProfile.id.in_(matched_donor_ids))
        .all()
    } if matched_donor_ids else set()
    notified_users = {
        row[0] for row in db.query(Notification.recipient_user_id)
        .filter(
            Notification.request_id == blood_request.id,
            Notification.notification_type == "blood_request_match",
            Notification.delivery_status == "DELIVERED",
        )
        .all()
    }
    notified_users.update(
        obj.recipient_user_id
        for obj in db.new
        if isinstance(obj, Notification)
        and obj.request_id == blood_request.id
        and obj.notification_type == "blood_request_match"
        and obj.delivery_status == "DELIVERED"
    )

    # Report actual committed-inbox candidates, not merely eligible matches.
    create_requester_match_notification(
        db=db,
        blood_request=blood_request,
        match_count=len(matches),
        notified_count=len(matched_users.intersection(notified_users)),
    )
    blood_request.eligible_donor_count = len(matches)
    blood_request.delivered_notification_count = len(matched_users.intersection(notified_users))
    blood_request.current_search_radius_km = max(
        getattr(blood_request, "current_search_radius_km", 25) or 25,
        radius_km,
    )

    return matches


# --------------------------------------------------
# CREATE EMERGENCY BLOOD REQUEST
# --------------------------------------------------

@router.post(
    "",
    response_model=BloodRequestResponse,
    status_code=status.HTTP_201_CREATED
)
def create_blood_request(
    request_data: BloodRequestCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user)
):

    if current_user.role != "requester":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only requester accounts can create blood requests"
        )

    if (
        (request_data.latitude is None)
        != (request_data.longitude is None)
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Latitude and longitude must both be provided or both be omitted"
        )

    selected_components = request_data.component_types or [request_data.component_type]
    duplicate = (
        db.query(BloodRequest)
        .filter(
            BloodRequest.requester_id == current_user.id,
            BloodRequest.status.in_(["open", "matched"]),
            BloodRequest.blood_group == request_data.blood_group,
            BloodRequest.component_types_csv == ",".join(selected_components),
            BloodRequest.hospital_name.ilike(request_data.hospital_name.strip()),
            BloodRequest.city.ilike(request_data.city.strip()),
        )
        .first()
    )
    if duplicate:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A similar active blood request already exists (request #{duplicate.id}).",
        )

    req_payload = request_data.model_dump(exclude={"component_types"})
    req_payload["component_types_csv"] = ",".join(selected_components)
    req_payload["component_type"] = selected_components[0]
    if req_payload.get("latitude") is None and req_payload.get("longitude") is None:
        coords = geocode_location(req_payload.get("city"), req_payload.get("locality"))
        if coords:
            req_payload["latitude"] = coords[0]
            req_payload["longitude"] = coords[1]

    expires_at = datetime.now(timezone.utc) + (timedelta(days=7) if req_payload.get("request_classification") == "SCHEDULED" else timedelta(hours=72))
    new_request = BloodRequest(
        requester_id=current_user.id,
        expires_at=expires_at,
        **req_payload
    )

    try:
        db.add(new_request)
        db.flush()
        db.refresh(new_request)

        # Record donor matches, participations, and notifications consistently.
        process_request_matches(db=db, blood_request=new_request, radius_km=25)

        db.commit()
        db.refresh(new_request)

    except ValueError as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(error)
        )

    except Exception:
        db.rollback()
        raise

    return new_request


@router.post("/{request_id}/donors/{donor_profile_id}")
def request_specific_donor(
    request_id: int,
    donor_profile_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user),
):
    if current_user.role != "requester":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only requester accounts can contact a donor through a request",
        )

    blood_request = db.query(BloodRequest).filter(
        BloodRequest.id == request_id,
        BloodRequest.requester_id == current_user.id,
    ).first()
    if blood_request is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Blood request not found")
    if expire_request_if_needed(db, blood_request):
        db.commit()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This blood request has expired")
    if blood_request.status not in ("open", "matched"):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This request is not active")

    try:
        eligible = find_compatible_donors(
            db,
            blood_request,
            radius_km=max(blood_request.current_search_radius_km or 25, 25),
        )
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(error))

    match = next((item for item in eligible if item["donor_id"] == donor_profile_id), None)
    if match is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="This donor is not eligible for the request's current search radius and preferences.",
        )

    donor = db.query(DonorProfile).filter(DonorProfile.id == donor_profile_id).first()
    if donor is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Donor profile not found")

    existing = db.query(DonationParticipation).filter(
        DonationParticipation.request_id == blood_request.id,
        DonationParticipation.donor_id == donor.id,
    ).first()
    if existing is not None:
        notification = db.query(Notification).filter(
            Notification.request_id == blood_request.id,
            Notification.recipient_user_id == donor.user_id,
            Notification.notification_type == "blood_request_match",
        ).first()
        return {
            "request_id": blood_request.id,
            "participation_id": existing.id,
            "status": existing.status,
            "delivery_status": (
                notification.delivery_status if notification else "SKIPPED_BY_DONOR_PREFERENCE"
            ),
            "already_exists": True,
            "eligibility_explanations": match["eligibility_explanations"],
        }

    participation = DonationParticipation(
        request_id=blood_request.id,
        donor_id=donor.id,
        donor_user_id=donor.user_id,
        status="PENDING",
    )
    db.add(participation)
    try:
        db.flush()
        delivered = create_blood_match_notification(db, donor.id, blood_request)
        db.commit()
        db.refresh(participation)
    except Exception:
        db.rollback()
        raise

    return {
        "request_id": blood_request.id,
        "participation_id": participation.id,
        "status": participation.status,
        "delivery_status": "DELIVERED" if delivered else "SKIPPED_BY_DONOR_PREFERENCE",
        "already_exists": False,
        "eligibility_explanations": match["eligibility_explanations"],
    }


# --------------------------------------------------
# GET MY BLOOD REQUESTS
# --------------------------------------------------

@router.get(
    "/my",
    response_model=list[BloodRequestResponse]
)
def get_my_requests(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user)
):

    requests = (
        db.query(BloodRequest)
        .filter(
            BloodRequest.requester_id == current_user.id
        )
        .order_by(BloodRequest.created_at.desc())
        .all()
    )

    return requests


# --------------------------------------------------
# GET ALL OPEN BLOOD REQUESTS
# --------------------------------------------------

@router.get(
    "",
    response_model=list[BloodRequestResponse]
)
def get_open_requests(
    city: str | None = Query(
        default=None,
        min_length=2,
        max_length=100
    ),
    blood_group: str | None = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user)
):

    query = db.query(BloodRequest).filter(
        BloodRequest.status == "open"
    )

    if city:
        query = query.filter(
            BloodRequest.city.ilike(city)
        )

    if blood_group:
        valid_groups = (
            "A+", "A-", "B+", "B-",
            "AB+", "AB-", "O+", "O-"
        )

        if blood_group not in valid_groups:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Invalid blood group"
            )

        query = query.filter(
            BloodRequest.blood_group == blood_group
        )

    rows = query.order_by(
        BloodRequest.created_at.desc()
    ).all()

    safe_results = []
    expired_any = False
    for req in rows:
        if expire_request_if_needed(db, req):
            expired_any = True
            continue
        item = BloodRequestResponse.model_validate(req)
        # Never expose requester contact phone publicly before donor acceptance
        if req.requester_id != current_user.id and current_user.role != "admin":
            item.contact_phone = None
        safe_results.append(item)
    if expired_any:
        db.commit()
    return safe_results


# --------------------------------------------------
# GET BLOOD REQUEST BY ID
# --------------------------------------------------

@router.get(
    "/{request_id}",
    response_model=BloodRequestResponse
)
def get_request_by_id(
    request_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user)
):

    blood_request = db.query(BloodRequest).filter(
        BloodRequest.id == request_id
    ).first()

    if not blood_request:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Blood request not found"
        )

    if (
        blood_request.requester_id != current_user.id
        and current_user.role != "admin"
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot view another user's request"
        )

    return blood_request


# --------------------------------------------------
# FIND AND SAVE COMPATIBLE DONORS
# --------------------------------------------------

@router.get(
    "/{request_id}/matches",
    response_model=list[DonorMatchResponse]
)
def get_request_matches(
    request_id: int,
    radius_km: int = Query(default=10),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user)
):

    blood_request = db.query(BloodRequest).filter(
        BloodRequest.id == request_id
    ).first()

    if not blood_request:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Blood request not found"
        )

    if (
        blood_request.requester_id != current_user.id
        and current_user.role != "admin"
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot view matches for another user's request"
        )

    if expire_request_if_needed(db, blood_request):
        db.commit()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This blood request has expired")

    if blood_request.status not in ("open", "matched"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Matching is unavailable for closed requests"
        )

    try:
        matches = process_request_matches(
            db=db,
            blood_request=blood_request,
            radius_km=radius_km
        )

        db.commit()

        return matches

    except ValueError as error:
        db.rollback()

        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(error)
        )

    except Exception:
        db.rollback()
        raise


@router.post("/{request_id}/escalate")
def escalate_request_search_radius(
    request_id: int,
    radius_km: int = Query(default=50),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user),
):
    blood_request = db.query(BloodRequest).filter(BloodRequest.id == request_id).first()
    if blood_request is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Blood request not found")
    if blood_request.requester_id != current_user.id and current_user.role != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You cannot escalate another user's request")
    if radius_km not in (50, 100):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Escalation radius must be 50 or 100 km")
    if radius_km <= (blood_request.current_search_radius_km or 25):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Choose a larger radius than the current search")
    if expire_request_if_needed(db, blood_request):
        db.commit()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This blood request has expired")
    if blood_request.status not in ("open", "matched"):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Matching is unavailable for closed requests")

    try:
        matches = process_request_matches(db, blood_request, radius_km=radius_km)
        db.commit()
        return {
            "request_id": blood_request.id,
            "current_search_radius_km": blood_request.current_search_radius_km,
            "eligible_donor_count": len(matches),
            "delivered_notification_count": blood_request.delivered_notification_count,
        }
    except ValueError as error:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(error))
    except Exception:
        db.rollback()
        raise


# --------------------------------------------------
# UPDATE BLOOD REQUEST STATUS
# --------------------------------------------------

@router.patch(
    "/{request_id}/status",
    response_model=BloodRequestResponse
)
def update_request_status(
    request_id: int,
    status_data: BloodRequestStatusUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user)
):

    blood_request = db.query(BloodRequest).filter(
        BloodRequest.id == request_id
    ).first()

    if not blood_request:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Blood request not found"
        )

    if (
        blood_request.requester_id != current_user.id
        and current_user.role != "admin"
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot update another user's request"
        )

    if blood_request.status in ("fulfilled", "cancelled"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This request is already closed"
        )

    blood_request.status = status_data.status

    if status_data.status == "cancelled":
        blood_request.cancellation_reason = status_data.cancellation_reason.strip()
        now_utc = datetime.now(timezone.utc)
        db.query(DonationParticipation).filter(
            DonationParticipation.request_id == blood_request.id,
            DonationParticipation.status == "PENDING"
        ).update({
            DonationParticipation.status: "CANCELLED",
            DonationParticipation.cancelled_at: now_utc
        })

    try:
        db.commit()
        db.refresh(blood_request)

    except Exception:
        db.rollback()
        raise

    return blood_request
