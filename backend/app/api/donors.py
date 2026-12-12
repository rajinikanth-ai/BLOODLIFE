from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Query,
    status
)
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.models.donor_profile import DonorProfile
from app.models.user import User

from app.schemas.donor import (
    DonorProfileCreate,
    DonorProfileUpdate,
    DonorProfileResponse,
    AvailabilityUpdate,
    NearbyDonorResponse
)

from app.core.dependencies import get_verified_user
from app.services.location_service import (
    calculate_distance_km,
    geocode_location
)
from app.services.matching_service import RBC_COMPATIBILITY


router = APIRouter(
    prefix="/api/donors",
    tags=["Donors"]
)


def require_donor(user: User):
    if user.role != "donor":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only donor accounts can manage donor profiles"
        )


def serialize_donor_profile(profile: DonorProfile, user: User) -> DonorProfileResponse:
    res = DonorProfileResponse.model_validate(profile)
    res.full_name = user.full_name
    res.email = user.email
    if profile.date_of_birth is None:
        res.date_of_birth = user.date_of_birth
    if profile.gender is None:
        res.gender = user.gender
    if profile.phone is not None:
        res.phone = profile.phone
    completed_fields = (
        profile.blood_group,
        profile.city,
        profile.state,
        profile.pin_code,
        profile.date_of_birth,
        profile.phone,
        profile.address,
        profile.last_donation_date,
        profile.profile_photo_url,
    )
    res.profile_completion_percentage = round(sum(value is not None and value != "" for value in completed_fields) * 100 / len(completed_fields))
    res.verified_contact_status = "UNVERIFIED"
    if profile.phone and user.phone == profile.phone:
        res.verified_contact_status = "PROFILE_PHONE_ON_FILE"
    res.eligibility_status = "ELIGIBLE" if profile.is_available else "NOT_AVAILABLE"
    return res


# --------------------------------------------------
# CREATE DONOR PROFILE
# --------------------------------------------------

@router.post(
    "/me",
    response_model=DonorProfileResponse,
    status_code=status.HTTP_201_CREATED
)
def create_donor_profile(
    profile_data: DonorProfileCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user)
):
    require_donor(current_user)

    existing_profile = db.query(DonorProfile).filter(
        DonorProfile.user_id == current_user.id
    ).first()

    if existing_profile:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Donor profile already exists"
        )

    data_dict = profile_data.model_dump(exclude={"full_name"})

    # Update full name on user if provided
    if profile_data.full_name and profile_data.full_name.strip():
        current_user.full_name = profile_data.full_name.strip()
    if profile_data.phone:
        current_user.phone = profile_data.phone
    if profile_data.date_of_birth is not None:
        current_user.date_of_birth = profile_data.date_of_birth
    if profile_data.gender is not None:
        current_user.gender = profile_data.gender

    # Auto-resolve coordinates if missing
    if data_dict.get("latitude") is None or data_dict.get("longitude") is None:
        coords = geocode_location(data_dict.get("city"), data_dict.get("locality"))
        if coords:
            data_dict["latitude"] = coords[0]
            data_dict["longitude"] = coords[1]

    availability_status = data_dict.get("availability_status", "AVAILABLE")
    new_profile = DonorProfile(
        user_id=current_user.id,
        is_available=availability_status == "AVAILABLE",
        **data_dict
    )

    try:
        db.add(new_profile)
        db.commit()
        db.refresh(new_profile)
        db.refresh(current_user)

    except Exception:
        db.rollback()
        raise

    return serialize_donor_profile(new_profile, current_user)


# --------------------------------------------------
# GET MY DONOR PROFILE
# --------------------------------------------------

@router.get(
    "/me",
    response_model=DonorProfileResponse
)
def get_my_donor_profile(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user)
):
    require_donor(current_user)

    profile = db.query(DonorProfile).filter(
        DonorProfile.user_id == current_user.id
    ).first()

    if not profile:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Donor profile not found"
        )

    # Auto-geocode if legacy record lacks coordinates
    if (profile.latitude is None or profile.longitude is None) and profile.city:
        coords = geocode_location(profile.city, profile.locality)
        if coords:
            profile.latitude = coords[0]
            profile.longitude = coords[1]
            try:
                db.commit()
                db.refresh(profile)
            except Exception:
                db.rollback()

    return serialize_donor_profile(profile, current_user)


# --------------------------------------------------
# UPDATE DONOR PROFILE
# --------------------------------------------------

@router.patch(
    "/me",
    response_model=DonorProfileResponse
)
def update_donor_profile(
    profile_data: DonorProfileUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user)
):
    require_donor(current_user)

    profile = db.query(DonorProfile).filter(
        DonorProfile.user_id == current_user.id
    ).first()

    if not profile:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Donor profile not found"
        )

    # Update full name if supplied
    if profile_data.full_name is not None and profile_data.full_name.strip():
        current_user.full_name = profile_data.full_name.strip()
    if profile_data.phone is not None:
        current_user.phone = profile_data.phone

    update_data = profile_data.model_dump(
        exclude_unset=True,
        exclude={"full_name"}
    )
    if "date_of_birth" in update_data:
        current_user.date_of_birth = update_data["date_of_birth"]
    if "gender" in update_data:
        current_user.gender = update_data["gender"]

    for field in ("blood_group", "city"):
        if field in update_data and update_data[field] is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"{field} cannot be null"
            )

    for field, value in update_data.items():
        setattr(profile, field, value)

    if "availability_status" in update_data:
        profile.is_available = profile.availability_status == "AVAILABLE"

    # If coordinates are still missing or city changed without explicit coords, auto-geocode
    if (profile.latitude is None or profile.longitude is None) and profile.city:
        coords = geocode_location(profile.city, profile.locality)
        if coords:
            profile.latitude = coords[0]
            profile.longitude = coords[1]

    try:
        db.commit()
        db.refresh(profile)
        db.refresh(current_user)

    except Exception:
        db.rollback()
        raise

    return serialize_donor_profile(profile, current_user)


# --------------------------------------------------
# UPDATE DONOR AVAILABILITY
# --------------------------------------------------

@router.patch(
    "/me/availability",
    response_model=DonorProfileResponse
)
def update_donor_availability(
    availability_data: AvailabilityUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user)
):
    require_donor(current_user)

    profile = db.query(DonorProfile).filter(
        DonorProfile.user_id == current_user.id
    ).first()

    if not profile:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Donor profile not found"
        )

    profile.is_available = availability_data.is_available
    if availability_data.availability_status:
        profile.availability_status = availability_data.availability_status
        profile.is_available = availability_data.availability_status == "AVAILABLE"
    elif availability_data.is_available:
        profile.availability_status = "AVAILABLE"
    else:
        profile.availability_status = "TEMPORARILY_UNAVAILABLE"

    try:
        db.commit()
        db.refresh(profile)

    except Exception:
        db.rollback()
        raise

    return serialize_donor_profile(profile, current_user)


# --------------------------------------------------
# NEARBY DONOR DISCOVERY
# --------------------------------------------------

@router.get(
    "/nearby",
    response_model=list[NearbyDonorResponse]
)
def find_nearby_donors(
    city: str | None = Query(default=None, max_length=100),
    latitude: float | None = Query(default=None, ge=-90, le=90),
    longitude: float | None = Query(default=None, ge=-180, le=180),
    radius_km: int = Query(default=10, ge=1, le=200),
    blood_group: str | None = Query(default=None),
    locality: str | None = Query(default=None),
    compatible_only: bool = Query(default=False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_verified_user)
):
    valid_blood_groups = {
        "A+", "A-", "B+", "B-",
        "AB+", "AB-", "O+", "O-"
    }

    if blood_group and blood_group not in valid_blood_groups:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Invalid blood group"
        )

    search_lat = latitude
    search_lon = longitude

    if (search_lat is None or search_lon is None) and city:
        coords = geocode_location(city, locality)
        if coords:
            search_lat, search_lon = coords

    # Eligible donors: available, consenting, not the current user
    query = db.query(DonorProfile, User).join(
        User,
        User.id == DonorProfile.user_id,
    ).filter(
        DonorProfile.user_id != current_user.id,
        DonorProfile.is_available.is_(True),
        DonorProfile.discovery_consent.is_(True),
        User.is_active.is_(True),
        User.account_approval_status == "APPROVED",
    )

    if blood_group:
        if compatible_only and blood_group in RBC_COMPATIBILITY:
            query = query.filter(
                DonorProfile.blood_group.in_(RBC_COMPATIBILITY[blood_group])
            )
        else:
            query = query.filter(
                DonorProfile.blood_group == blood_group
            )

    if locality and locality.strip():
        query = query.filter(
            DonorProfile.locality.ilike(f"%{locality.strip()}%")
        )

    donors = query.all()
    nearby_donors = []

    for donor, donor_user in donors:
        donor_lat = donor.latitude
        donor_lon = donor.longitude

        # Self-heal missing coordinates on legacy donor records
        if donor_lat is None or donor_lon is None:
            resolved = geocode_location(donor.city, donor.locality)
            if resolved:
                donor_lat, donor_lon = resolved
                donor.latitude = donor_lat
                donor.longitude = donor_lon
                try:
                    db.commit()
                except Exception:
                    db.rollback()

        if search_lat is not None and search_lon is not None and donor_lat is not None and donor_lon is not None:
            dist = calculate_distance_km(
                search_lat,
                search_lon,
                donor_lat,
                donor_lon
            )

            if dist <= radius_km:
                nearby_donors.append({
                    "id": donor.id,
                    "blood_group": donor.blood_group,
                    "city": donor.city,
                    "locality": donor.locality,
                    # Approximate coordinates for privacy protection
                    "latitude": round(donor_lat, 2),
                    "longitude": round(donor_lon, 2),
                    "is_available": donor.is_available,
                    "is_verified": donor_user.is_verified,
                    "distance_km": round(dist, 2)
                })
        elif (search_lat is None or search_lon is None) and city and donor.city:
            clean_search_city = city.strip().lower()
            clean_donor_city = donor.city.strip().lower()

            if clean_search_city in clean_donor_city or clean_donor_city in clean_search_city:
                nearby_donors.append({
                    "id": donor.id,
                    "blood_group": donor.blood_group,
                    "city": donor.city,
                    "locality": donor.locality,
                    "latitude": round(donor_lat, 2) if donor_lat is not None else None,
                    "longitude": round(donor_lon, 2) if donor_lon is not None else None,
                    "is_available": donor.is_available,
                    "is_verified": donor_user.is_verified,
                    "distance_km": None
                })

    nearby_donors.sort(
        key=lambda d: (d["distance_km"] is None, d["distance_km"] or 0)
    )

    return nearby_donors
