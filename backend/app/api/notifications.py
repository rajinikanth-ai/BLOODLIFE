from datetime import datetime, timezone
from typing import List, Optional
from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    status
)
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.models.notification import Notification
from app.models.user import User
from app.models.blood_request import BloodRequest
from app.models.donation_participation import DonationParticipation
from app.schemas.donation_lifecycle import (
    NotificationDetailedResponse,
    RequestSummary
)
from app.schemas.notification import (
    NotificationReadResponse,
    NotificationPreferences,
    NotificationPreferencesUpdate,
)
from app.core.dependencies import get_verified_user
from app.services.lifecycle_service import ACTIVE_CONTACT_EXCHANGE_STATUSES


router = APIRouter(
    prefix="/api/notifications",
    tags=["Notifications"]
)


# --------------------------------------------------
# GET MY NOTIFICATIONS (ENRICHED WITH REQUEST & PARTICIPATION)
# --------------------------------------------------

@router.get(
    "",
    response_model=List[NotificationDetailedResponse]
)
def get_my_notifications(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user)
):
    notifications = (
        db.query(Notification)
        .filter(
            Notification.recipient_user_id == current_user.id
        )
        .order_by(Notification.created_at.desc())
        .all()
    )

    enriched_list = []
    for notif in notifications:
        item = NotificationDetailedResponse.model_validate(notif)

        # Lookup blood request details
        if notif.request_id:
            req = db.query(BloodRequest).filter(BloodRequest.id == notif.request_id).first()
            if req:
                requester = db.query(User).filter(User.id == req.requester_id).first()
                req_name = requester.full_name if requester else f"Requester #{req.requester_id}"

                # Check if current user has a participation record for this request
                part = db.query(DonationParticipation).filter(
                    DonationParticipation.request_id == req.id,
                    DonationParticipation.donor_user_id == current_user.id
                ).first()
                if part:
                    item.participation_id = part.id
                    item.participation_status = part.status

                # Strictly enforce privacy: exchange requester contacts ONLY after donor accepts
                can_reveal_contacts = (
                    part is not None
                    and part.status in ACTIVE_CONTACT_EXCHANGE_STATUSES
                )
                req_phone = req.contact_phone if can_reveal_contacts else None
                req_email = requester.email if (requester and can_reveal_contacts) else None

                item.requester_phone = req_phone
                item.requester_email = req_email
                item.request = RequestSummary(
                    id=req.id,
                    requester_name=req_name,
                    patient_name=getattr(req, "patient_name", None),
                    blood_group=req.blood_group,
                    component_types=req.component_types,
                    units_required=req.units_required,
                    units_fulfilled=getattr(req, "units_fulfilled", 0) or 0,
                    hospital_name=req.hospital_name,
                    city=req.city,
                    locality=req.locality,
                    urgency=req.urgency,
                    status=req.status,
                    required_date=getattr(req, "required_date", None),
                    requester_phone=req_phone,
                    requester_email=req_email,
                    notes=req.notes,
                    created_at=req.created_at
                )

        enriched_list.append(item)

    return enriched_list


# --------------------------------------------------
# GET UNREAD NOTIFICATION COUNT
# --------------------------------------------------

@router.get("/unread-count")
def get_unread_notification_count(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user)
):
    count = (
        db.query(Notification)
        .filter(
            Notification.recipient_user_id == current_user.id,
            Notification.is_read.is_(False)
        )
        .count()
    )

    return {
        "unread_count": count
    }


# --------------------------------------------------
# MARK NOTIFICATION AS READ
# --------------------------------------------------

@router.patch(
    "/{notification_id}/read",
    response_model=NotificationReadResponse
)
def mark_notification_as_read(
    notification_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user)
):
    notification = (
        db.query(Notification)
        .filter(
            Notification.id == notification_id,
            Notification.recipient_user_id == current_user.id
        )
        .first()
    )

    if notification is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notification not found"
        )

    if not notification.is_read:
        notification.is_read = True
        notification.read_at = datetime.now(timezone.utc)

        try:
            db.commit()
            db.refresh(notification)
        except Exception:
            db.rollback()
            raise

    return {
        "message": "Notification marked as read",
        "notification": notification
    }


# --------------------------------------------------
# MARK ALL NOTIFICATIONS AS READ
# --------------------------------------------------

@router.patch("/read-all")
def mark_all_notifications_as_read(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user)
):
    now_utc = datetime.now(timezone.utc)
    db.query(Notification).filter(
        Notification.recipient_user_id == current_user.id,
        Notification.is_read.is_(False)
    ).update({
        Notification.is_read: True,
        Notification.read_at: now_utc
    })
    db.commit()
    return {"message": "All notifications marked as read"}


@router.get("/preferences", response_model=NotificationPreferences)
def get_notification_preferences(
    current_user: User = Depends(get_verified_user),
):
    return NotificationPreferences(
        notification_account_updates=current_user.notification_account_updates,
        notification_request_updates=current_user.notification_request_updates,
        notification_match_updates=current_user.notification_match_updates,
    )


@router.patch("/preferences", response_model=NotificationPreferences)
def update_notification_preferences(
    data: NotificationPreferencesUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user),
):
    for field in (
        "notification_account_updates",
        "notification_request_updates",
        "notification_match_updates",
    ):
        value = getattr(data, field)
        if value is not None:
            setattr(current_user, field, value)
    db.commit()
    db.refresh(current_user)
    return NotificationPreferences(
        notification_account_updates=current_user.notification_account_updates,
        notification_request_updates=current_user.notification_request_updates,
        notification_match_updates=current_user.notification_match_updates,
    )


@router.post("/{notification_id}/retry", response_model=NotificationReadResponse)
def retry_failed_notification(
    notification_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user),
):
    notification = db.query(Notification).filter(
        Notification.id == notification_id,
        Notification.recipient_user_id == current_user.id,
    ).first()
    if notification is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found")
    if notification.delivery_status != "FAILED":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only failed notifications can be retried.",
        )
    if notification.delivery_channel != "IN_APP":
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The configured delivery provider is unavailable for retry.",
        )

    now = datetime.now(timezone.utc)
    notification.is_read = False
    notification.read_at = None
    notification.created_at = now
    notification.delivery_status = "DELIVERED"
    notification.delivery_attempts += 1
    notification.sent_at = now
    notification.delivered_at = now
    notification.failed_at = None
    notification.failure_reason = None
    try:
        db.commit()
        db.refresh(notification)
    except Exception:
        db.rollback()
        raise
    return {"message": "Failed in-app notification delivered to the inbox.", "notification": notification}
