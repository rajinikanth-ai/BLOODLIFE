
from datetime import date, timedelta

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models.donor_profile import DonorProfile
from app.models.blood_request import BloodRequest
from app.models.user import User
from app.models.deferral_policy import DeferralPolicy
from app.services.compatibility_service import (
    compatible_donor_groups_for_component,
    compatible_red_blood_cell_donor_groups,
    is_valid_blood_group,
)
from app.services.location_service import calculate_distance_km, get_city_aliases


RBC_COMPATIBILITY = {
    recipient: list(donors)
    for recipient, donors in {
        group: compatible_red_blood_cell_donor_groups(group)
        for group in ("A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-")
    }.items()
}


def find_compatible_donors(
    db: Session,
    blood_request: BloodRequest,
    radius_km: int = 10
) -> list[dict]:

    if radius_km not in (5, 10, 25, 50, 100):
        raise ValueError("Radius must be 5, 10, 25, 50 or 100 km")

    if not is_valid_blood_group(blood_request.blood_group):
        raise ValueError("Invalid blood group")

    component_types = getattr(blood_request, "component_types", None) or [
        blood_request.component_type
    ]
    if isinstance(component_types, str):
        component_types = [component_types]
    compatible_groups = set()
    for component_type in component_types:
        compatible_groups.update(
            compatible_donor_groups_for_component(
                blood_request.blood_group,
                component_type,
            )
        )

    query = (
        db.query(DonorProfile, User)
        .join(User, User.id == DonorProfile.user_id)
        .filter(
            DonorProfile.user_id != blood_request.requester_id,
            DonorProfile.blood_group.in_(tuple(compatible_groups)),
            DonorProfile.is_available.is_(True),
            DonorProfile.availability_status == "AVAILABLE",
            DonorProfile.discovery_consent.is_(True),
            User.is_active.is_(True),
            User.account_approval_status == "APPROVED",
        )
    )
    if blood_request.request_classification == "EMERGENCY":
        query = query.filter(DonorProfile.emergency_available.is_(True))

    # Use coordinates as the source of truth when available. City filtering first
    # incorrectly discarded donors in nearby cities inside the requested radius.
    if blood_request.latitude is None or blood_request.longitude is None:
        city_aliases = get_city_aliases(blood_request.city or "")
        city_filters = (
            [DonorProfile.city.ilike(f"%{alias}%") for alias in city_aliases]
            if city_aliases
            else [DonorProfile.city.ilike(blood_request.city)]
        )
        query = query.filter(or_(*city_filters))

    donors = query.all()

    matches = []

    policy = db.query(DeferralPolicy).order_by(DeferralPolicy.id.desc()).first()
    deferral_days = policy.deferral_days if policy else 90

    for donor, user in donors:
        # A match must be contactable and geographically anchored when the
        # request itself has coordinates. Missing optional profile fields do not
        # prevent matching, but missing city/contact details do.
        if not donor.city or not (donor.phone or user.phone):
            continue

        if donor.last_donation_date:
            next_eligible = donor.last_donation_date + timedelta(days=deferral_days)
            if next_eligible > date.today():
                continue

        # Calculate distance only when both locations are available.
        if (
            blood_request.latitude is not None
            and blood_request.longitude is not None
        ):
            if donor.latitude is None or donor.longitude is None:
                continue
            distance = calculate_distance_km(
                blood_request.latitude,
                blood_request.longitude,
                donor.latitude,
                donor.longitude
            )

            if distance > radius_km:
                continue

        else:
            # City-level match only. Distance is unknown.
            distance = None

        component_explanations = [
            f"{component_type} blood-group screening"
            for component_type in component_types
            if donor.blood_group in compatible_donor_groups_for_component(
                blood_request.blood_group,
                component_type,
            )
        ]
        explanations = [
            "Account approved",
            "Donor is active and available",
            "Discovery consent is enabled",
            "Donor profile has contact and location details",
            *component_explanations,
        ]
        if blood_request.request_classification == "EMERGENCY":
            explanations.append("Emergency requests are enabled")
        explanations.append(
            f"Within {radius_km} km"
            if distance is not None
            else "City-level location match; exact distance could not be verified"
        )

        matches.append({
            "donor_id": donor.id,
            "blood_group": donor.blood_group,
            "city": donor.city,
            "locality": donor.locality,
            "distance_km": distance,
            "eligibility_explanations": explanations,
        })

    matches.sort(
        key=lambda donor: (
            donor["distance_km"] is None,
            donor["distance_km"] if donor["distance_km"] is not None else 0
        )
    )

    return matches
