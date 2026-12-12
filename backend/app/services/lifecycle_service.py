import logging
import os
from datetime import datetime, timezone, date, timedelta
from typing import Optional, List
from sqlalchemy.orm import Session
from fastapi import HTTPException, status

from app.core.config import settings
from app.models.blood_request import BloodRequest
from app.models.donor_profile import DonorProfile
from app.models.user import User
from app.models.notification import Notification
from app.models.donation_participation import DonationParticipation
from app.models.donation_record import DonationRecord
from app.models.donation_verification import DonationVerification
from app.models.donor_match import DonorMatch
from app.models.certificate import Certificate
from app.models.deferral_policy import DeferralPolicy
from app.models.donation_audit_log import DonationAuditLog
from app.services.matching_service import find_compatible_donors
from app.services.compatibility_service import compatible_donor_groups_for_component
from app.services.certificate_service import (
    generate_unique_certificate_number,
    generate_verification_code,
    generate_certificate_pdf,
    CERT_DIR
)

logger = logging.getLogger(__name__)

ACTIVE_CONTACT_EXCHANGE_STATUSES = {
    "ACCEPTED",
    "DONATION_REPORTED",
    "REQUESTER_CONFIRMED",
    "VERIFICATION_PENDING",
    "ADMIN_APPROVED",
    "CLARIFICATION_REQUIRED",
    "COMPLETED",
    "CERTIFICATE_ISSUED",
}


# --------------------------------------------------
# DEFERRAL POLICY HELPERS
# --------------------------------------------------

def get_or_create_deferral_policy(db: Session) -> DeferralPolicy:
    """Retrieve the system-wide clinical deferral policy or initialize default (90 days)."""
    policy = db.query(DeferralPolicy).first()
    if not policy:
        policy = DeferralPolicy(
            deferral_days=90,
            description="Standard clinical post-donation whole blood deferral period (90 days)"
        )
        db.add(policy)
        db.commit()
        db.refresh(policy)
    return policy


def record_audit_log(
    db: Session,
    participation_id: int,
    performed_by_user: User,
    action: str,
    previous_status: Optional[str],
    new_status: str,
    decision: Optional[str] = None,
    notes: Optional[str] = None,
    request_id: Optional[int] = None
) -> DonationAuditLog:
    """Record an immutable audit log entry for every donation lifecycle event."""
    log = DonationAuditLog(
        participation_id=participation_id,
        request_id=request_id,
        performed_by_user_id=performed_by_user.id,
        performed_by_name=performed_by_user.full_name,
        performed_by_role=performed_by_user.role,
        action=action,
        decision=decision,
        reason_or_notes=notes,
        previous_status=previous_status,
        updated_status=new_status
    )
    db.add(log)
    return log


def notification_preference_enabled(db: Session, recipient_user_id: int, notification_type: str) -> bool:
    recipient = db.query(User).filter(User.id == recipient_user_id).first()
    if recipient is None:
        return True
    if notification_type in ("account_application", "recovery_request", "account_information_request"):
        return recipient.notification_account_updates
    if notification_type in ("blood_request_match", "donor_match_found"):
        return recipient.notification_match_updates
    return recipient.notification_request_updates


def upsert_notification(
    db: Session,
    recipient_user_id: int,
    request_id: int,
    notification_type: str,
    title: str,
    message: str
) -> Notification:
    """
    Create or update a notification respecting the unique constraint
    (request_id, recipient_user_id, notification_type) so multiple donors
    acting on the same request never trigger an IntegrityError.
    """
    if not notification_preference_enabled(db, recipient_user_id, notification_type):
        return Notification(
            recipient_user_id=recipient_user_id,
            request_id=request_id,
            notification_type=notification_type,
            title=title,
            message=message,
            is_read=True,
            delivery_status="SKIPPED",
            delivery_attempts=0,
            sent_at=None,
            delivered_at=None,
            failure_reason="Recipient notification preference is disabled.",
        )
    now_utc = datetime.now(timezone.utc)
    for obj in db.new:
        if (
            isinstance(obj, Notification)
            and obj.recipient_user_id == recipient_user_id
            and obj.request_id == request_id
            and obj.notification_type == notification_type
        ):
            obj.title = title
            obj.message = message
            obj.is_read = False
            obj.read_at = None
            obj.created_at = now_utc
            obj.delivery_channel = "IN_APP"
            obj.delivery_status = "DELIVERED"
            obj.delivery_attempts += 1
            obj.sent_at = now_utc
            obj.delivered_at = now_utc
            obj.failed_at = None
            obj.failure_reason = None
            return obj

    existing = db.query(Notification).filter(
        Notification.recipient_user_id == recipient_user_id,
        Notification.request_id == request_id,
        Notification.notification_type == notification_type
    ).first()

    if existing:
        existing.title = title
        existing.message = message
        existing.is_read = False
        existing.read_at = None
        existing.created_at = now_utc
        existing.delivery_channel = "IN_APP"
        existing.delivery_status = "DELIVERED"
        existing.delivery_attempts += 1
        existing.sent_at = now_utc
        existing.delivered_at = now_utc
        existing.failed_at = None
        existing.failure_reason = None
        return existing

    notif = Notification(
        recipient_user_id=recipient_user_id,
        request_id=request_id,
        notification_type=notification_type,
        title=title,
        message=message,
        is_read=False,
        delivery_channel="IN_APP",
        delivery_status="DELIVERED",
        delivery_attempts=1,
        sent_at=now_utc,
        delivered_at=now_utc,
    )
    db.add(notif)
    return notif


def notify_all_admins(
    db: Session,
    notification_type: str,
    title: str,
    message: str,
    request_id: Optional[int] = None
) -> int:
    """Broadcast a high-priority notification to all active system administrators."""
    admins = db.query(User).filter(User.role == "admin", User.is_active == True).all()
    count = 0
    for admin in admins:
        upsert_notification(
            db=db,
            recipient_user_id=admin.id,
            request_id=request_id or 0,
            notification_type=notification_type,
            title=title,
            message=message
        )
        count += 1
    return count


def calculate_donor_eligibility(db: Session, donor_profile: DonorProfile) -> dict:
    """Calculate whether a donor is currently eligible based on post-donation deferral rules."""
    policy = get_or_create_deferral_policy(db)
    if not donor_profile.last_donation_date:
        return {
            "deferral_days": policy.deferral_days,
            "description": policy.description,
            "next_eligible_date": None,
            "is_currently_eligible": True,
            "days_remaining": 0
        }

    next_date = donor_profile.last_donation_date + timedelta(days=policy.deferral_days)
    today = date.today()
    days_remaining = max(0, (next_date - today).days)
    is_eligible = days_remaining == 0

    return {
        "deferral_days": policy.deferral_days,
        "description": policy.description,
        "next_eligible_date": next_date,
        "is_currently_eligible": is_eligible,
        "days_remaining": days_remaining
    }


# --------------------------------------------------
# NOTIFY & MATCH PARTICIPATIONS ON NEW REQUEST
# --------------------------------------------------

def create_participations_for_request(
    db: Session,
    blood_request: BloodRequest,
    radius_km: int = 25
) -> int:
    """
    Find matching eligible donors and create individual DonationParticipation
    and Notification records. Prevents duplicate participations and duplicate notifications.
    """
    matches = find_compatible_donors(
        db=db,
        blood_request=blood_request,
        radius_km=radius_km
    )

    created_count = 0
    policy = db.query(DeferralPolicy).order_by(DeferralPolicy.id.desc()).first()
    deferral_days = policy.deferral_days if policy else 90
    today = date.today()

    for match in matches:
        donor_id = match["donor_id"]
        donor = db.query(DonorProfile).filter(DonorProfile.id == donor_id).first()
        if not donor:
            continue

        # Check post-donation deferral period
        if donor.last_donation_date:
            next_eligible = donor.last_donation_date + timedelta(days=deferral_days)
            if next_eligible > today:
                # Donor is in deferral window
                continue

        # Prevent duplicate participation for the same request
        pending_part = any(
            isinstance(obj, DonationParticipation)
            and getattr(obj, "request_id", None) == blood_request.id
            and getattr(obj, "donor_id", None) == donor.id
            for obj in db.new
        )
        if not pending_part:
            existing_part = db.query(DonationParticipation).filter(
                DonationParticipation.request_id == blood_request.id,
                DonationParticipation.donor_id == donor.id
            ).first()

            if not existing_part:
                part = DonationParticipation(
                    request_id=blood_request.id,
                    donor_id=donor.id,
                    donor_user_id=donor.user_id,
                    status="PENDING"
                )
                db.add(part)
                created_count += 1

        # Prevent duplicate notifications (check session.new and database)
        pending_notif = any(
            isinstance(obj, Notification)
            and getattr(obj, "request_id", None) == blood_request.id
            and getattr(obj, "recipient_user_id", None) == donor.user_id
            and getattr(obj, "notification_type", None) == "blood_request_match"
            for obj in db.new
        )
        if not pending_notif:
            existing_notif = db.query(Notification).filter(
                Notification.request_id == blood_request.id,
                Notification.recipient_user_id == donor.user_id,
                Notification.notification_type == "blood_request_match"
            ).first()

            if not existing_notif:
                if not notification_preference_enabled(db, donor.user_id, "blood_request_match"):
                    continue
                notif = Notification(
                    recipient_user_id=donor.user_id,
                    request_id=blood_request.id,
                    notification_type="blood_request_match",
                    title=f"Emergency Blood Request: {blood_request.blood_group}",
                    message=(
                        f"A patient urgently needs {blood_request.blood_group} blood at {blood_request.hospital_name}, {blood_request.city}. "
                        f"Required: {blood_request.units_required} unit(s). Urgency: {blood_request.urgency.upper()}. "
                        "Please review the request details and choose to Accept or Decline."
                    ),
                    is_read=False,
                    delivery_channel="IN_APP",
                    delivery_status="DELIVERED",
                    delivery_attempts=1,
                    sent_at=datetime.now(timezone.utc),
                    delivered_at=datetime.now(timezone.utc),
                )
                db.add(notif)

    return created_count


# --------------------------------------------------
# DONOR ACCEPT REQUEST
# --------------------------------------------------

def donor_accept_request(
    db: Session,
    participation_id: int,
    donor_user: User
) -> DonationParticipation:
    """
    Donor accepts an emergency blood request. Validates eligibility, request state,
    and performs an atomic transition from PENDING -> ACCEPTED to prevent race conditions.
    Unlocks contact exchange and notifies the requester.
    """
    part = db.query(DonationParticipation).filter(
        DonationParticipation.id == participation_id
    ).first()

    if not part:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Donation participation record not found"
        )

    if part.donor_user_id != donor_user.id and donor_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to accept this request"
        )

    if part.status == "ACCEPTED":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You have already accepted this blood request"
        )

    if part.status == "DECLINED":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You have already rejected this blood request and cannot accept it"
        )

    if part.status != "PENDING":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot accept request in {part.status} state"
        )

    blood_req = db.query(BloodRequest).filter(
        BloodRequest.id == part.request_id
    ).first()

    if not blood_req or blood_req.status in ("fulfilled", "cancelled"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This blood request is already closed, cancelled, or fulfilled"
        )

    expires_at = blood_req.expires_at
    if expires_at is not None and expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at is not None and expires_at <= datetime.now(timezone.utc):
        now = datetime.now(timezone.utc)
        blood_req.status = "cancelled"
        blood_req.cancellation_reason = "Request expired automatically"
        blood_req.updated_at = now
        db.query(DonationParticipation).filter(
            DonationParticipation.request_id == blood_req.id,
            DonationParticipation.status == "PENDING",
        ).update({
            DonationParticipation.status: "EXPIRED",
            DonationParticipation.expired_at: now,
            DonationParticipation.updated_at: now,
        })
        db.commit()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This blood request has expired")

    if blood_req.requester_id == donor_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot accept your own blood request"
        )

    # Verify donor profile & deferral eligibility
    donor_profile = db.query(DonorProfile).filter(
        DonorProfile.id == part.donor_id
    ).first()
    if donor_profile:
        if not donor_profile.is_available or getattr(donor_profile, "availability_status", "AVAILABLE") != "AVAILABLE":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This donor profile is not currently available for matching.",
            )
        requested_components = blood_req.component_types or [blood_req.component_type]
        compatible = any(
            donor_profile.blood_group in compatible_donor_groups_for_component(
                blood_req.blood_group,
                component_type,
            )
            for component_type in requested_components
        )
        if not compatible:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This donor blood group is not eligible for the requested component.",
            )
        if not donor_profile.discovery_consent:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This donor has disabled discovery.")
        if blood_req.request_classification == "EMERGENCY" and not donor_profile.emergency_available:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This donor is not available for emergency requests.")
        donor_user = db.query(User).filter(User.id == donor_profile.user_id).first()
        if not donor_profile.city or not (donor_profile.phone or (donor_user and donor_user.phone)):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="The donor profile is incomplete for secure coordination.")
        eligibility = calculate_donor_eligibility(db, donor_profile)
        if not eligibility["is_currently_eligible"]:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"You are currently in a {eligibility['deferral_days']}-day post-donation recovery window ({eligibility['days_remaining']} day(s) remaining)."
            )

    now_utc = datetime.now(timezone.utc)

    # Atomic conditional transition to prevent race conditions / duplicate acceptance
    updated_rows = (
        db.query(DonationParticipation)
        .filter(
            DonationParticipation.id == part.id,
            DonationParticipation.status == "PENDING"
        )
        .update(
            {
                DonationParticipation.status: "ACCEPTED",
                DonationParticipation.accepted_at: now_utc,
                DonationParticipation.updated_at: now_utc,
            },
            synchronize_session=False
        )
    )
    if updated_rows == 0:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This blood request has already been responded to"
        )

    db.expire(part)
    part = db.query(DonationParticipation).filter(DonationParticipation.id == participation_id).first()

    # Transition blood request from 'open' to 'matched'
    if blood_req.status == "open":
        blood_req.status = "matched"
        blood_req.updated_at = now_utc

    # Sync DonorMatch status if exists
    donor_match = db.query(DonorMatch).filter(
        DonorMatch.request_id == blood_req.id,
        DonorMatch.donor_id == part.donor_id
    ).first()
    if donor_match:
        donor_match.status = "accepted"

    # Mark donor's match notification as read
    db.query(Notification).filter(
        Notification.request_id == blood_req.id,
        Notification.recipient_user_id == donor_user.id,
        Notification.notification_type == "blood_request_match",
        Notification.is_read.is_(False)
    ).update({
        Notification.is_read: True,
        Notification.read_at: now_utc
    })

    # Audit log
    record_audit_log(
        db=db,
        participation_id=part.id,
        performed_by_user=donor_user,
        action="DONOR_ACCEPTED",
        previous_status="PENDING",
        new_status="ACCEPTED",
        decision="ACCEPT",
        notes="Donor accepted request and unlocked secure contact exchange.",
        request_id=blood_req.id
    )

    # Notify requester (privacy-safe: contact details viewed securely via authorized API)
    donor_name_safe = donor_user.full_name
    upsert_notification(
        db=db,
        recipient_user_id=blood_req.requester_id,
        request_id=blood_req.id,
        notification_type="donor_accepted",
        title=f"Donor Accepted: Request #{blood_req.id}",
        message=(
            f"Voluntary donor {donor_name_safe} has ACCEPTED your {blood_req.blood_group} request "
            f"at {blood_req.hospital_name}. Contact details are now unlocked in your Request Tracking panel."
        )
    )
    db.commit()
    db.refresh(part)
    return part


# --------------------------------------------------
# DONOR DECLINE / REJECT REQUEST
# --------------------------------------------------

def donor_decline_request(
    db: Session,
    participation_id: int,
    donor_user: User
) -> DonationParticipation:
    """
    Donor rejects/declines an emergency blood request.
    Prevents duplicate response or post-report rejection.
    Removes actionable request from unread pending notifications without exposing private contacts.
    """
    part = db.query(DonationParticipation).filter(
        DonationParticipation.id == participation_id
    ).first()

    if not part:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Donation participation record not found"
        )

    if part.donor_user_id != donor_user.id and donor_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to reject this request"
        )

    if part.status == "DECLINED":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You have already rejected this blood request"
        )

    if part.status in ("COMPLETED", "VERIFICATION_PENDING", "DONATION_REPORTED", "REQUESTER_CONFIRMED"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot reject request after donation is reported (status: {part.status})"
        )

    if part.status != "PENDING":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot reject request in {part.status} state"
        )

    now_utc = datetime.now(timezone.utc)
    updated_rows = (
        db.query(DonationParticipation)
        .filter(
            DonationParticipation.id == part.id,
            DonationParticipation.status == "PENDING"
        )
        .update(
            {
                DonationParticipation.status: "DECLINED",
                DonationParticipation.declined_at: now_utc,
                DonationParticipation.updated_at: now_utc,
            },
            synchronize_session=False
        )
    )
    if updated_rows == 0:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This blood request has already been responded to"
        )

    db.expire(part)
    part = db.query(DonationParticipation).filter(DonationParticipation.id == participation_id).first()

    blood_req = db.query(BloodRequest).filter(
        BloodRequest.id == part.request_id
    ).first()

    # Sync DonorMatch status if exists
    if blood_req:
        donor_match = db.query(DonorMatch).filter(
            DonorMatch.request_id == blood_req.id,
            DonorMatch.donor_id == part.donor_id
        ).first()
        if donor_match:
            donor_match.status = "declined"

        # Mark match notification read so it leaves unread pending alerts
        db.query(Notification).filter(
            Notification.request_id == blood_req.id,
            Notification.recipient_user_id == donor_user.id,
            Notification.notification_type == "blood_request_match",
            Notification.is_read.is_(False)
        ).update({
            Notification.is_read: True,
            Notification.read_at: now_utc
        })

        # Audit log
        record_audit_log(
            db=db,
            participation_id=part.id,
            performed_by_user=donor_user,
            action="DONOR_REJECTED",
            previous_status="PENDING",
            new_status="DECLINED",
            decision="REJECT",
            notes="Donor declined participation; private contact details remained locked.",
            request_id=blood_req.id
        )

        # Notify requester anonymously (no donor identity/contact exposed)
        upsert_notification(
            db=db,
            recipient_user_id=blood_req.requester_id,
            request_id=blood_req.id,
            notification_type="donor_declined",
            title=f"Donor Declined: Request #{blood_req.id}",
            message=(
                f"A matched donor was unable to participate for request #{blood_req.id}. "
                "BloodLife is continuing to match other available donors."
            )
        )

    db.commit()
    db.refresh(part)
    return part


# --------------------------------------------------
# DONOR REPORT DONATION OCCURRED (Stage 0 -> Stage 1)
# --------------------------------------------------

def donor_report_donation(
    db: Session,
    participation_id: int,
    donor_user: User,
    donation_date_val: date,
    hospital_name_val: str,
    hospital_location_val: str,
    units_donated_val: int = 1,
    proof_reference_val: Optional[str] = None,
    donor_notes_val: Optional[str] = None
) -> DonationParticipation:
    """
    Donor reports that they have donated blood for this request.
    Initially enters status: DONATION_REPORTED.
    The donor must NOT receive an e-certificate at this stage.
    Notifies original requester for mandatory Stage 1 confirmation.
    """
    part = db.query(DonationParticipation).filter(
        DonationParticipation.id == participation_id
    ).first()

    if not part:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Donation participation record not found"
        )

    if part.donor_user_id != donor_user.id and donor_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to report donation for this record"
        )

    if part.status != "ACCEPTED":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot report donation for request in {part.status} status. Must be ACCEPTED first."
        )

    if donation_date_val > date.today():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Donation date cannot be in the future"
        )

    old_status = part.status
    part.donation_date = donation_date_val
    part.hospital_name = hospital_name_val.strip()
    part.hospital_location = hospital_location_val.strip()
    part.units_donated = max(1, units_donated_val)
    part.proof_reference = proof_reference_val.strip() if proof_reference_val else None
    part.donor_notes = donor_notes_val.strip() if donor_notes_val else None
    part.donation_reported_at = datetime.now(timezone.utc)
    part.status = "DONATION_REPORTED"

    blood_req = db.query(BloodRequest).filter(
        BloodRequest.id == part.request_id
    ).first()

    # Audit log
    record_audit_log(
        db=db,
        participation_id=part.id,
        performed_by_user=donor_user,
        action="DONATION_REPORTED",
        previous_status=old_status,
        new_status="DONATION_REPORTED",
        notes=part.donor_notes,
        request_id=part.request_id
    )

    if blood_req:
        upsert_notification(
            db=db,
            recipient_user_id=blood_req.requester_id,
            request_id=blood_req.id,
            notification_type="donation_reported",
            title=f"Donation Reported: Confirmation Required (#{blood_req.id})",
            message=(
                f"Voluntary donor {donor_user.full_name} has reported donating {part.units_donated} unit(s) "
                f"on {part.donation_date} at {part.hospital_name}. "
                "Please review and confirm or reject this donation in your Requester Dashboard."
            )
        )

    db.commit()
    db.refresh(part)
    return part


# --------------------------------------------------
# REQUESTER CONFIRMATION (Mandatory Stage 1)
# --------------------------------------------------

def requester_confirm_or_reject_donation(
    db: Session,
    participation_id: int,
    requester_user: User,
    confirmation: str,
    confirmed_date: Optional[date] = None,
    confirmed_units: Optional[int] = None,
    rejection_reason: Optional[str] = None,
    notes: Optional[str] = None
) -> DonationParticipation:
    """
    Original requester confirms or rejects the donor's self-reported donation.
    Security Rules:
      - Only original requester (or admin override) can confirm or reject.
      - Donors CANNOT confirm their own donation.
      - Unrelated users cannot confirm another request's donation.
      - After confirmation: status becomes REQUESTER_CONFIRMED.
      - If rejected: status becomes REQUESTER_REJECTED.
      - Certificate is NOT issued at this stage.
    """
    part = db.query(DonationParticipation).filter(
        DonationParticipation.id == participation_id
    ).first()

    if not part:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Donation participation record not found"
        )

    # 1. SECURITY: Prevent donor self-confirmation
    if requester_user.id == part.donor_user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Security Violation: Donors cannot confirm or reject their own blood donations"
        )

    blood_req = db.query(BloodRequest).filter(
        BloodRequest.id == part.request_id
    ).first()

    # 2. SECURITY: Only the original blood requester can confirm/reject
    if requester_user.role != "admin" and (not blood_req or blood_req.requester_id != requester_user.id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Security Violation: Only the original blood requester can confirm or reject this donation"
        )

    # Status must be DONATION_REPORTED or CLARIFICATION_REQUIRED
    if part.status not in ("DONATION_REPORTED", "CLARIFICATION_REQUIRED", "VERIFICATION_PENDING"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot confirm/reject donation in {part.status} status. It must be in DONATION_REPORTED or CLARIFICATION_REQUIRED."
        )

    conf_upper = confirmation.strip().upper()
    if conf_upper not in ("CONFIRM", "REJECT", "VERIFIED", "REJECTED"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Confirmation choice must be CONFIRM or REJECT"
        )

    is_confirm = conf_upper in ("CONFIRM", "VERIFIED")
    now_utc = datetime.now(timezone.utc)
    old_status = part.status

    if is_confirm:
        part.requester_user_id = requester_user.id
        part.requester_confirmation_status = "CONFIRMED"
        part.requester_confirmed_at = now_utc
        part.requester_confirmed_date = confirmed_date or part.donation_date or date.today()
        part.requester_confirmed_units = confirmed_units or part.units_donated or 1
        part.requester_notes = notes.strip() if notes else None
        part.status = "REQUESTER_CONFIRMED"

        # Record audit log
        record_audit_log(
            db=db,
            participation_id=part.id,
            performed_by_user=requester_user,
            action="REQUESTER_CONFIRMED",
            previous_status=old_status,
            new_status="REQUESTER_CONFIRMED",
            decision="CONFIRM",
            notes=part.requester_notes,
            request_id=part.request_id
        )

        # Notify active administrators for Queue Review
        notify_all_admins(
            db=db,
            notification_type="donation_requester_confirmed",
            title=f"Admin Queue: Requester Confirmed Donation (#{part.request_id})",
            message=(
                f"Requester {requester_user.full_name} confirmed donation for request #{part.request_id} "
                f"({part.requester_confirmed_units} units on {part.requester_confirmed_date}). "
                "Awaiting final verification and certificate approval in the Admin Verification Queue."
            ),
            request_id=part.request_id
        )

        # Notify donor
        upsert_notification(
            db=db,
            recipient_user_id=part.donor_user_id,
            request_id=part.request_id,
            notification_type="donation_requester_confirmed",
            title=f"Donation Confirmed by Requester (#{part.request_id})",
            message=(
                f"Great news! The requester has confirmed your donation of {part.requester_confirmed_units} unit(s). "
                "Your donation is now queued for final administrative verification and official e-certificate approval."
            )
        )

    else:
        # Rejection requires reason
        if not rejection_reason or not rejection_reason.strip():
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="A valid reason must be provided when rejecting a reported donation."
            )

        part.requester_user_id = requester_user.id
        part.requester_confirmation_status = "REJECTED"
        part.requester_confirmed_at = now_utc
        part.requester_rejection_reason = rejection_reason.strip()
        part.requester_notes = notes.strip() if notes else None
        part.status = "REQUESTER_REJECTED"

        # Record audit log
        record_audit_log(
            db=db,
            participation_id=part.id,
            performed_by_user=requester_user,
            action="REQUESTER_REJECTED",
            previous_status=old_status,
            new_status="REQUESTER_REJECTED",
            decision="REJECT",
            notes=part.requester_rejection_reason,
            request_id=part.request_id
        )

        # Notify active administrators of rejected report for review
        notify_all_admins(
            db=db,
            notification_type="donation_requester_rejected",
            title=f"Notice: Requester Rejected Donation (#{part.request_id})",
            message=(
                f"Requester {requester_user.full_name} rejected reported donation for request #{part.request_id}. "
                f"Reason: {part.requester_rejection_reason}"
            ),
            request_id=part.request_id
        )

        # Notify donor
        upsert_notification(
            db=db,
            recipient_user_id=part.donor_user_id,
            request_id=part.request_id,
            notification_type="donation_requester_rejected",
            title=f"Donation Update: Unconfirmed (#{part.request_id})",
            message=(
                f"The requester could not confirm your reported donation for request #{part.request_id}. "
                f"Reason provided: {part.requester_rejection_reason}. Please contact support if this is in error."
            )
        )

    db.commit()
    db.refresh(part)
    return part


# --------------------------------------------------
# ADMIN VERIFICATION AND APPROVAL (Mandatory Stage 2)
# --------------------------------------------------

def admin_process_donation_decision(
    db: Session,
    participation_id: int,
    admin_user: User,
    decision: str,
    admin_notes: str
) -> dict:
    """
    Authorized administrator reviews the donation, compares donor report with requester confirmation,
    and approves, rejects, or requests clarification.
    Rules:
      - Admin approval MUST BE IMPOSSIBLE if requester confirmation is missing or rejected.
      - Discrepancies between donor report and requester confirmation must be flagged.
      - Official E-Certificate is ONLY generated upon successful admin approval.
    """
    if admin_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrative privileges are strictly required to approve blood donations"
        )

    part = db.query(DonationParticipation).filter(
        DonationParticipation.id == participation_id
    ).first()

    if not part:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Donation participation record not found"
        )

    blood_req = db.query(BloodRequest).filter(
        BloodRequest.id == part.request_id
    ).first()

    dec_upper = decision.strip().upper()
    if dec_upper not in ("APPROVE", "REJECT", "REQUEST_CLARIFICATION"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Decision must be APPROVE, REJECT, or REQUEST_CLARIFICATION"
        )

    clean_notes = admin_notes.strip() if admin_notes else ""
    if not clean_notes:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="An administrative note or reason is required for all review decisions"
        )

    # 1. ENFORCE: Admin approval requires prior requester confirmation
    if dec_upper == "APPROVE":
        if part.requester_confirmation_status != "CONFIRMED":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Admin approval is impossible without prior requester confirmation. "
                    f"Current requester status: {part.requester_confirmation_status or 'PENDING_REQUESTER_REVIEW'}."
                )
            )

        if part.status not in ("REQUESTER_CONFIRMED", "VERIFICATION_PENDING"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot approve donation in {part.status} status. It must be REQUESTER_CONFIRMED."
            )

        # 2. DISCREPANCY CHECK: compare donor's report with requester's confirmation
        discrepancies = []
        if part.requester_confirmed_date and part.donation_date and part.requester_confirmed_date != part.donation_date:
            discrepancies.append(
                f"Date conflict: Donor reported {part.donation_date}, but Requester confirmed {part.requester_confirmed_date}"
            )
        if part.requester_confirmed_units and part.units_donated and part.requester_confirmed_units != part.units_donated:
            discrepancies.append(
                f"Units conflict: Donor reported {part.units_donated}, but Requester confirmed {part.requester_confirmed_units}"
            )

        if discrepancies and "DISCREPANCY_RESOLVED" not in clean_notes.upper():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Discrepancy detected between donor report and requester confirmation: {'; '.join(discrepancies)}. "
                    "Admin must request clarification or explicitly document 'DISCREPANCY_RESOLVED' in admin notes."
                )
            )

    now_utc = datetime.now(timezone.utc)
    old_status = part.status

    if dec_upper == "APPROVE":
        part.admin_user_id = admin_user.id
        part.admin_decision = "APPROVED"
        part.admin_decision_at = now_utc
        part.admin_notes = clean_notes
        part.status = "COMPLETED"
        part.verified_at = now_utc
        part.completed_at = now_utc

        # Verified units: requester-confirmed units takes precedence if available
        verified_units = part.requester_confirmed_units or part.units_donated or 1
        verified_date = part.requester_confirmed_date or part.donation_date or date.today()

        # Update blood request fulfilled count
        if blood_req:
            blood_req.units_fulfilled = (blood_req.units_fulfilled or 0) + verified_units
            if blood_req.units_fulfilled >= blood_req.units_required:
                blood_req.status = "fulfilled"
            else:
                blood_req.status = "matched"
            blood_req.updated_at = now_utc

        donor_user = db.query(User).filter(User.id == part.donor_user_id).first()
        donor_profile = db.query(DonorProfile).filter(DonorProfile.id == part.donor_id).first()
        donor_display_name = donor_user.full_name if donor_user else "Voluntary Donor"
        donor_bg = donor_profile.blood_group if donor_profile else (blood_req.blood_group if blood_req else "O+")

        # Create Permanent Donation Record (Prevent Duplicates)
        donation_rec = db.query(DonationRecord).filter(
            DonationRecord.participation_id == part.id
        ).first()

        if not donation_rec:
            donation_rec = DonationRecord(
                participation_id=part.id,
                request_id=part.request_id,
                donor_id=part.donor_id,
                donor_user_id=part.donor_user_id,
                donor_name=donor_display_name,
                blood_group=donor_bg,
                units_donated=verified_units,
                donation_date=verified_date,
                hospital_name=part.hospital_name or (blood_req.hospital_name if blood_req else "Certified Hospital"),
                hospital_location=part.hospital_location or (blood_req.city if blood_req else "Local Medical Center"),
                verification_status="VERIFIED",
                verifier_user_id=admin_user.id,
                verifier_name=f"Admin: {admin_user.full_name}",
                verifier_role="Authorized Administrator",
                verification_timestamp=now_utc,
                verification_notes=clean_notes,
                certificate_issued=True
            )
            db.add(donation_rec)
            db.flush()

        # Generate Official E-Certificate ONLY NOW
        existing_cert = db.query(Certificate).filter(
            Certificate.donation_record_id == donation_rec.id
        ).first()

        certificate = existing_cert
        if not certificate:
            cert_number = generate_unique_certificate_number()
            verification_code = generate_verification_code()

            certificate = Certificate(
                certificate_number=cert_number,
                verification_code=verification_code,
                donation_record_id=donation_rec.id,
                donor_user_id=part.donor_user_id,
                donor_name=donation_rec.donor_name,
                donation_date=donation_rec.donation_date,
                hospital_name=donation_rec.hospital_name,
                hospital_location=donation_rec.hospital_location,
                blood_group=donation_rec.blood_group,
                units_donated=verified_units,
                status="ISSUED",
                verification_status="VERIFIED",
                issued_at=now_utc
            )
            db.add(certificate)
            db.flush()

            # Generate PDF file (cache locally if writable; production downloads also stream dynamically)
            frontend_base = settings.primary_frontend_url
            verify_url = f"{frontend_base}/verify-certificate/{verification_code}"
            pdf_bytes = generate_certificate_pdf(certificate, verify_url)

            file_path = os.path.join(CERT_DIR, f"{cert_number}.pdf")
            try:
                os.makedirs(CERT_DIR, exist_ok=True)
                with open(file_path, "wb") as f:
                    f.write(pdf_bytes)
                certificate.pdf_path = file_path
            except OSError as fs_err:
                logger.warning(f"Could not cache PDF on local disk (using dynamic streaming): {fs_err}")
                certificate.pdf_path = None

        # Update Donor Profile last donation date & availability (clinical deferral)
        if donor_profile:
            donor_profile.last_donation_date = verified_date
            donor_profile.is_available = False

        # Record Audit Logs
        record_audit_log(
            db=db,
            participation_id=part.id,
            performed_by_user=admin_user,
            action="ADMIN_APPROVED",
            previous_status=old_status,
            new_status="COMPLETED",
            decision="APPROVE",
            notes=clean_notes,
            request_id=part.request_id
        )
        record_audit_log(
            db=db,
            participation_id=part.id,
            performed_by_user=admin_user,
            action="CERTIFICATE_ISSUED",
            previous_status="COMPLETED",
            new_status="CERTIFICATE_ISSUED",
            decision="ISSUED",
            notes=f"E-Certificate {certificate.certificate_number} officially issued.",
            request_id=part.request_id
        )

        # Notify Donor of Official Certificate
        upsert_notification(
            db=db,
            recipient_user_id=part.donor_user_id,
            request_id=part.request_id,
            notification_type="donation_verified",
            title="Official E-Certificate Issued!",
            message=(
                f"Your donation for request #{part.request_id} has been verified by the requester and officially approved "
                f"by BloodLife administration. Your recognition certificate ({certificate.certificate_number}) is ready to download."
            )
        )

        # Notify Requester of completed fulfillment
        if blood_req:
            upsert_notification(
                db=db,
                recipient_user_id=blood_req.requester_id,
                request_id=blood_req.id,
                notification_type="donation_verified",
                title=f"Donation Approved for Request #{blood_req.id}",
                message=(
                    f"Administrator has approved the verified donation of {verified_units} unit(s). "
                    f"Your request fulfillment has been updated ({blood_req.units_fulfilled}/{blood_req.units_required} units)."
                )
            )

        db.commit()
        db.refresh(part)
        return {
            "status": "APPROVED",
            "message": "Donation officially approved and e-certificate generated.",
            "participation": part,
            "certificate_number": certificate.certificate_number
        }

    elif dec_upper == "REJECT":
        part.admin_user_id = admin_user.id
        part.admin_decision = "REJECTED"
        part.admin_decision_at = now_utc
        part.admin_notes = clean_notes
        part.status = "ADMIN_REJECTED"

        record_audit_log(
            db=db,
            participation_id=part.id,
            performed_by_user=admin_user,
            action="ADMIN_REJECTED",
            previous_status=old_status,
            new_status="ADMIN_REJECTED",
            decision="REJECT",
            notes=clean_notes,
            request_id=part.request_id
        )

        # Notify Donor & Requester
        upsert_notification(
            db=db,
            recipient_user_id=part.donor_user_id,
            request_id=part.request_id,
            notification_type="donation_rejected",
            title=f"Donation Review Update: Request #{part.request_id}",
            message=f"Administrator review rejected this donation record. Note: {clean_notes}"
        )
        if blood_req:
            upsert_notification(
                db=db,
                recipient_user_id=blood_req.requester_id,
                request_id=blood_req.id,
                notification_type="donation_rejected",
                title=f"Donation Review Update: Request #{blood_req.id}",
                message=f"Administrator rejected the donation reported for request #{blood_req.id}. Note: {clean_notes}"
            )

        db.commit()
        db.refresh(part)
        return {
            "status": "REJECTED",
            "message": "Donation was rejected by administration.",
            "participation": part
        }

    else:
        # REQUEST_CLARIFICATION
        part.admin_user_id = admin_user.id
        part.admin_decision = "CLARIFICATION_REQUESTED"
        part.admin_decision_at = now_utc
        part.admin_notes = clean_notes
        part.clarification_requested_at = now_utc
        part.clarification_notes = clean_notes
        part.status = "CLARIFICATION_REQUIRED"

        record_audit_log(
            db=db,
            participation_id=part.id,
            performed_by_user=admin_user,
            action="CLARIFICATION_REQUESTED",
            previous_status=old_status,
            new_status="CLARIFICATION_REQUIRED",
            decision="REQUEST_CLARIFICATION",
            notes=clean_notes,
            request_id=part.request_id
        )

        # Notify Donor & Requester to provide clarification
        upsert_notification(
            db=db,
            recipient_user_id=part.donor_user_id,
            request_id=part.request_id,
            notification_type="admin_clarification_requested",
            title=f"Clarification Required: Request #{part.request_id}",
            message=f"BloodLife Administration requested clarification on your donation: {clean_notes}"
        )
        if blood_req:
            upsert_notification(
                db=db,
                recipient_user_id=blood_req.requester_id,
                request_id=blood_req.id,
                notification_type="admin_clarification_requested",
                title=f"Clarification Required: Request #{blood_req.id}",
                message=f"BloodLife Administration requested clarification on a donation for request #{blood_req.id}: {clean_notes}"
            )

        db.commit()
        db.refresh(part)
        return {
            "status": "CLARIFICATION_REQUIRED",
            "message": "Donation flagged for clarification. Relevant parties have been notified.",
            "participation": part
        }


# --------------------------------------------------
# ADMIN REVOKE CERTIFICATE
# --------------------------------------------------

def admin_revoke_certificate(
    db: Session,
    certificate_id: int,
    admin_user: User,
    revocation_reason: str
) -> Certificate:
    """
    Authorized administrator revokes an issued certificate.
    Audited action: updates certificate status to REVOKED and logs event.
    """
    if admin_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only administrators can revoke certificates"
        )

    cert = db.query(Certificate).filter(Certificate.id == certificate_id).first()
    if not cert:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Certificate record not found"
        )

    if cert.status == "REVOKED":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This certificate has already been revoked"
        )

    clean_reason = revocation_reason.strip() if revocation_reason else ""
    if not clean_reason:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="A revocation reason is required"
        )

    now_utc = datetime.now(timezone.utc)
    cert.status = "REVOKED"
    cert.verification_status = "REVOKED"
    cert.revoked_at = now_utc
    cert.revoked_by_user_id = admin_user.id
    cert.revocation_reason = clean_reason

    # Update donation record and participation if linked
    if cert.donation_record_id:
        record = db.query(DonationRecord).filter(DonationRecord.id == cert.donation_record_id).first()
        if record:
            record.verification_status = "REVOKED"
            if record.participation_id:
                part = db.query(DonationParticipation).filter(DonationParticipation.id == record.participation_id).first()
                if part:
                    part.status = "CERTIFICATE_REVOKED"
                    record_audit_log(
                        db=db,
                        participation_id=part.id,
                        performed_by_user=admin_user,
                        action="CERTIFICATE_REVOKED",
                        previous_status="COMPLETED",
                        new_status="CERTIFICATE_REVOKED",
                        decision="REVOKED",
                        notes=clean_reason,
                        request_id=part.request_id
                    )

    # Notify donor
    db.add(Notification(
        recipient_user_id=cert.donor_user_id,
        request_id=0,
        notification_type="certificate_revoked",
        title=f"Certificate Notice: {cert.certificate_number} Revoked",
        message=f"Certificate #{cert.certificate_number} was revoked by administration. Reason: {clean_reason}",
        is_read=False
    ))

    db.commit()
    db.refresh(cert)
    return cert


# --------------------------------------------------
# UNIFIED COMPATIBILITY VERIFICATION BRIDGE
# --------------------------------------------------

def verify_donation(
    db: Session,
    participation_id: int,
    verifier_user: User,
    outcome: str,
    units_verified: int = 1,
    verification_notes: Optional[str] = None
) -> dict:
    """
    Unified verification entry point:
      - If called by requester: performs Stage 1 (Requester Confirmation).
      - If called by admin: performs Stage 2 (Admin Approval), strictly requiring prior Stage 1 confirmation.
    """
    part = db.query(DonationParticipation).filter(
        DonationParticipation.id == participation_id
    ).first()

    if not part:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Donation participation record not found"
        )

    # Prevent donor self-verification
    if verifier_user.id == part.donor_user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Security Violation: Donors cannot verify their own blood donations"
        )

    blood_req = db.query(BloodRequest).filter(
        BloodRequest.id == part.request_id
    ).first()

    # Route based on role
    if verifier_user.role != "admin":
        # Requester confirmation
        if not blood_req or blood_req.requester_id != verifier_user.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only the blood requester or an authorized administrator can verify this donation"
            )
        conf_choice = "CONFIRM" if outcome.upper() == "VERIFIED" else "REJECT"
        part = requester_confirm_or_reject_donation(
            db=db,
            participation_id=participation_id,
            requester_user=verifier_user,
            confirmation=conf_choice,
            confirmed_units=units_verified,
            rejection_reason=verification_notes if conf_choice == "REJECT" else None,
            notes=verification_notes
        )
        return {
            "status": part.requester_confirmation_status,
            "message": "Requester confirmation submitted. Awaiting administrative approval.",
            "participation": part
        }
    else:
        # Admin approval
        dec_choice = "APPROVE" if outcome.upper() == "VERIFIED" else "REJECT"
        res = admin_process_donation_decision(
            db=db,
            participation_id=participation_id,
            admin_user=verifier_user,
            decision=dec_choice,
            admin_notes=verification_notes or f"Admin decision: {dec_choice}"
        )
        return {
            "status": res["status"],
            "message": res["message"],
            "participation": res["participation"]
        }


# --------------------------------------------------
# ADMIN QUEUE RETRIEVAL & AUDIT TRAIL HELPERS
# --------------------------------------------------

def get_admin_verification_queue_items(db: Session) -> List[dict]:
    """Retrieve all donation participations in review or completed states for the Admin Queue."""
    participations = (
        db.query(DonationParticipation)
        .filter(
            DonationParticipation.status.in_([
                "DONATION_REPORTED",
                "REQUESTER_CONFIRMED",
                "REQUESTER_REJECTED",
                "VERIFICATION_PENDING",
                "CLARIFICATION_REQUIRED",
                "ADMIN_APPROVED",
                "ADMIN_REJECTED",
                "COMPLETED",
                "CERTIFICATE_ISSUED",
                "CERTIFICATE_REVOKED"
            ])
        )
        .order_by(DonationParticipation.updated_at.desc())
        .all()
    )

    items = []
    for p in participations:
        donor_u = db.query(User).filter(User.id == p.donor_user_id).first()
        donor_p = db.query(DonorProfile).filter(DonorProfile.id == p.donor_id).first()
        req_item = db.query(BloodRequest).filter(BloodRequest.id == p.request_id).first()
        req_u = db.query(User).filter(User.id == req_item.requester_id).first() if req_item else None

        # Check for discrepancy
        has_disc = False
        disc_details = []
        if p.requester_confirmed_date and p.donation_date and p.requester_confirmed_date != p.donation_date:
            has_disc = True
            disc_details.append(f"Date conflict: Donor ({p.donation_date}) vs Requester ({p.requester_confirmed_date})")
        if p.requester_confirmed_units and p.units_donated and p.requester_confirmed_units != p.units_donated:
            has_disc = True
            disc_details.append(f"Units conflict: Donor ({p.units_donated}) vs Requester ({p.requester_confirmed_units})")

        # Check certificate
        cert_info = None
        cert = None
        if p.status in ("COMPLETED", "CERTIFICATE_ISSUED", "CERTIFICATE_REVOKED"):
            rec = db.query(DonationRecord).filter(DonationRecord.participation_id == p.id).first()
            if rec:
                cert = db.query(Certificate).filter(Certificate.donation_record_id == rec.id).first()

        items.append({
            "participation_id": p.id,
            "request_id": p.request_id,
            "status": p.status,
            "donor_user_id": p.donor_user_id,
            "donor_name": donor_u.full_name if donor_u else f"Donor #{p.donor_id}",
            "donor_email": donor_u.email if donor_u else None,
            "donor_blood_group": donor_p.blood_group if donor_p else None,
            "requester_user_id": req_item.requester_id if req_item else 0,
            "requester_name": req_u.full_name if req_u else "Unknown Requester",
            "requester_email": req_u.email if req_u else None,
            "hospital_name": p.hospital_name or (req_item.hospital_name if req_item else "Hospital"),
            "hospital_location": p.hospital_location or (req_item.city if req_item else "City"),
            "donor_reported_date": p.donation_date,
            "donor_reported_units": p.units_donated or 1,
            "donor_proof_reference": p.proof_reference,
            "donor_notes": p.donor_notes,
            "donation_reported_at": p.donation_reported_at,
            "requester_confirmation_status": p.requester_confirmation_status,
            "requester_confirmed_date": p.requester_confirmed_date,
            "requester_confirmed_units": p.requester_confirmed_units,
            "requester_confirmed_at": p.requester_confirmed_at,
            "requester_rejection_reason": p.requester_rejection_reason,
            "requester_notes": p.requester_notes,
            "has_discrepancy": has_disc,
            "discrepancy_details": "; ".join(disc_details) if disc_details else None,
            "admin_decision": p.admin_decision,
            "admin_notes": p.admin_notes,
            "admin_decision_at": p.admin_decision_at,
            "certificate_id": cert.id if cert else None,
            "certificate_number": cert.certificate_number if cert else None,
            "certificate_status": cert.status if cert else None,
            "created_at": p.created_at,
            "updated_at": p.updated_at
        })

    return items


def get_participation_audit_trail(db: Session, participation_id: int) -> List[DonationAuditLog]:
    """Retrieve chronologically ordered audit logs for a participation record."""
    return (
        db.query(DonationAuditLog)
        .filter(DonationAuditLog.participation_id == participation_id)
        .order_by(DonationAuditLog.created_at.asc())
        .all()
    )


def get_authorized_contact_exchange(
    db: Session,
    participation_id: int,
    current_user: User
) -> dict:
    """
    Retrieve exchanged contact details for an ACCEPTED participation.
    Strictly enforces:
      - Only the original requester, the accepting donor, or an admin can access.
      - Contact details remain locked (403/409) until the donor has accepted.
    """
    part = db.query(DonationParticipation).filter(
        DonationParticipation.id == participation_id
    ).first()
    if not part:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Donation participation record not found"
        )

    blood_req = db.query(BloodRequest).filter(
        BloodRequest.id == part.request_id
    ).first()
    if not blood_req:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Associated blood request not found"
        )

    is_donor = part.donor_user_id == current_user.id
    is_requester = blood_req.requester_id == current_user.id
    is_admin = current_user.role == "admin"

    if not (is_donor or is_requester or is_admin):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to access contact details for this request"
        )

    if part.status not in ACTIVE_CONTACT_EXCHANGE_STATUSES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Contact details are locked until the donor accepts this request (current status: {part.status})"
        )

    donor_user = db.query(User).filter(User.id == part.donor_user_id).first()
    donor_prof = db.query(DonorProfile).filter(DonorProfile.id == part.donor_id).first()
    requester_user = db.query(User).filter(User.id == blood_req.requester_id).first()

    hospital_addr_parts = [p for p in [blood_req.locality, blood_req.city] if p]

    return {
        "participation_id": part.id,
        "request_id": blood_req.id,
        "status": part.status,
        "accepted_at": part.accepted_at,
        "contact_exchange_unlocked": True,
        "donor_name": donor_user.full_name if donor_user else f"Donor #{part.donor_id}",
        "donor_phone": donor_prof.phone if donor_prof else None,
        "donor_email": donor_user.email if donor_user else None,
        "donor_blood_group": donor_prof.blood_group if donor_prof else blood_req.blood_group,
        "donor_city": donor_prof.city if donor_prof else None,
        "donor_locality": donor_prof.locality if donor_prof else None,
        "donor_is_available": donor_prof.is_available if donor_prof else None,
        "requester_name": requester_user.full_name if requester_user else f"Requester #{blood_req.requester_id}",
        "requester_phone": blood_req.contact_phone,
        "requester_email": requester_user.email if requester_user else None,
        "patient_name": getattr(blood_req, "patient_name", None),
        "hospital_name": blood_req.hospital_name,
        "hospital_address": ", ".join(hospital_addr_parts) if hospital_addr_parts else blood_req.city,
        "required_date": getattr(blood_req, "required_date", None),
        "notes": blood_req.notes,
    }
