from datetime import datetime, timedelta, timezone
import json
import secrets
from typing import List, Optional, Literal
from fastapi import APIRouter, Depends, HTTPException, status, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.db.database import get_db, engine
from app.models.user import User
from app.models.donor_profile import DonorProfile
from app.models.blood_request import BloodRequest
from app.models.donation_participation import DonationParticipation
from app.models.donation_record import DonationRecord
from app.models.certificate import Certificate
from app.models.account_audit_log import AccountAuditLog
from app.models.notification import Notification
from app.models.donation_verification import DonationVerification
from app.core.dependencies import get_current_user
from app.services.account_risk_service import update_user_risk, verification_token_hash
from app.scripts.backup_db import perform_database_backup
from app.schemas.donation_lifecycle import (
    AdminDonationQueueItem,
    AdminDecisionInput,
    CertificateRevokeInput,
    AuditLogResponse
)
from app.services.lifecycle_service import (
    get_admin_verification_queue_items,
    admin_process_donation_decision,
    admin_revoke_certificate,
    get_participation_audit_trail,
    upsert_notification
)


class AdminRequestModerateInput(BaseModel):
    action: str = Field(pattern="^(cancel|reopen)$")
    reason: str = Field(min_length=3, max_length=300)


class AccountReviewDecisionInput(BaseModel):
    action: Literal[
        "approve", "reject", "suspend", "restore", "flag",
        "confirm_fraud", "confirm_violation",
    ]
    reason: str = Field(min_length=3, max_length=500)

    @field_validator("reason")
    @classmethod
    def require_nonblank_reason(cls, value: str) -> str:
        normalized = value.strip()
        if len(normalized) < 3:
            raise ValueError("A meaningful reason is required.")
        return normalized


class EmailReviewDecisionInput(BaseModel):
    action: Literal["review_pending", "reviewed", "verified_manually", "rejected"]
    method: str | None = Field(default=None, max_length=100)
    evidence_note: str = Field(default="", max_length=1000)
    reason: str = Field(default="", max_length=500)


class AccountInformationRequestInput(BaseModel):
    message: str = Field(min_length=3, max_length=1000)


class RecoveryInitiateInput(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


router = APIRouter(
    prefix="/api/admin",
    tags=["Administration"]
)


def require_admin(user: User) -> None:
    if user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges required.",
        )


@router.get("/accounts/review-summary")
def get_account_review_summary(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_admin(current_user)
    accounts = db.query(User).filter(User.role.in_(["donor", "requester"]))
    users = accounts.all()
    domains = set()
    disposable_count = 0
    for user in users:
        domain = user.email.rsplit("@", 1)[-1].lower()
        try:
            signals = json.loads(user.risk_signals or "[]")
        except (TypeError, json.JSONDecodeError):
            signals = []
        if "disposable_email_domain" in signals:
            disposable_count += 1
            domains.add(domain)
        if any(
            signal in signals
            for signal in (
                "unusual_email_domain_pattern",
                "email_domain_not_configured_for_delivery",
            )
        ):
            domains.add(domain)

    return {
        "total_registered_accounts": accounts.count(),
        "pending_approvals": accounts.filter(User.account_approval_status == "PENDING").count(),
        "approved_accounts": accounts.filter(User.account_approval_status == "APPROVED").count(),
        "rejected_accounts": accounts.filter(User.account_approval_status == "REJECTED").count(),
        "suspended_accounts": accounts.filter(User.account_approval_status == "SUSPENDED").count(),
        "donor_count": accounts.filter(User.role == "donor").count(),
        "requester_count": accounts.filter(User.role == "requester").count(),
        "fraud_alerts": accounts.filter(
            (User.risk_score >= 20) | (User.review_status == "UNDER_ADMIN_REVIEW")
        ).count(),
        "verified_accounts": accounts.filter(User.is_verified.is_(True)).count(),
        "unverified_accounts": accounts.filter(User.is_verified.is_(False)).count(),
        "under_review": accounts.filter(User.review_status == "UNDER_ADMIN_REVIEW").count(),
        "suspicious_email_domains": sorted(domains),
        "disposable_email_registrations": disposable_count,
        "repeated_failed_verification_attempts": accounts.filter(
            User.verification_failed_attempts >= 3
        ).count(),
        "flagged_donor_accounts": accounts.filter(
            User.role == "donor",
            (User.risk_score >= 20) | (User.review_status == "UNDER_ADMIN_REVIEW"),
        ).count(),
        "flagged_requester_accounts": accounts.filter(
            User.role == "requester",
            (User.risk_score >= 20) | (User.review_status == "UNDER_ADMIN_REVIEW"),
        ).count(),
        "confirmed_fraudulent_accounts": accounts.filter(
            User.fraudulent_request_count > 0
        ).count(),
        "suspended_accounts": accounts.filter(
            (User.review_status == "SUSPENDED") | (User.is_active.is_(False))
        ).count(),
    }


@router.get("/accounts/review-queue")
def get_account_review_queue(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    status_filter: Optional[str] = None,
    flagged: Optional[bool] = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=250),
):
    require_admin(current_user)
    query = db.query(User).filter(User.role.in_(["donor", "requester"]))
    if status_filter:
        normalized = status_filter.upper()
        query = query.filter(
            User.account_approval_status == normalized
            if hasattr(User, "account_approval_status")
            else User.review_status == normalized
        )
    if flagged:
        query = query.filter(
            (User.risk_score >= 20) | (User.review_status == "UNDER_ADMIN_REVIEW")
        )
    users = (
        query
        .order_by(User.risk_score.desc(), User.created_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    return [
        {
            "id": user.id,
            "full_name": user.full_name,
            "email": user.email,
            "role": user.role,
            "is_active": user.is_active,
            "is_verified": user.is_verified,
            "email_verification_status": user.email_verification_status,
            "email_verified_at": user.email_verified_at,
            "email_review_method": getattr(user, "email_review_method", None),
            "email_reviewed_at": getattr(user, "email_reviewed_at", None),
            "email_reviewed_by": getattr(user, "email_reviewed_by", None),
            "email_review_note": getattr(user, "email_review_note", None),
            "registration_reference": getattr(user, "registration_reference", None),
            "profile_completion_status": getattr(user, "profile_completion_status", "INCOMPLETE"),
            "account_information_request": getattr(user, "account_information_request", None),
            "risk_score": user.risk_score,
            "risk_level": user.risk_level,
            "risk_signals": json.loads(user.risk_signals or "[]"),
            "review_status": user.review_status,
            "flagged_reason": user.flagged_reason,
            "verification_failed_attempts": user.verification_failed_attempts,
            "created_at": user.created_at,
            "account_reviewed_at": user.account_reviewed_at,
            "account_approval_status": getattr(user, "account_approval_status", "PENDING"),
            "email_admin_approved": getattr(user, "email_admin_approved", False),
            "phone": user.phone,
            "date_of_birth": user.date_of_birth,
            "gender": user.gender,
            "state": user.state,
            "district": user.district,
            "city": user.city,
            "pin_code": user.pin_code,
            "terms_accepted": user.terms_accepted,
            "terms_accepted_at": user.terms_accepted_at,
            "terms_version": user.terms_version,
            "created_at": user.created_at,
        }
        for user in users
    ]


@router.post("/accounts/{user_id}/review")
def review_account(
    user_id: int,
    data: AccountReviewDecisionInput,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_admin(current_user)
    user = db.query(User).filter(
        User.id == user_id,
        User.role.in_(["donor", "requester"]),
    ).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")

    now = datetime.now(timezone.utc)
    action = data.action
    if action == "approve":
        user.review_status = "APPROVED"
        user.account_approval_status = "APPROVED"
        user.is_active = True
        user.is_verified = user.email_verification_status in ("EMAIL_VERIFIED", "EMAIL_VERIFIED_MANUALLY")
        user.email_admin_approved = user.email_verification_status in ("EMAIL_REVIEWED", "EMAIL_VERIFIED", "EMAIL_VERIFIED_MANUALLY")
        user.account_reviewed_at = now
        user.flagged_reason = None
        user.profile_completion_status = "COMPLETE"
        update_user_risk(user)
    elif action == "reject":
        user.review_status = "REJECTED"
        user.account_approval_status = "REJECTED"
        user.email_admin_approved = False
        user.is_active = False
        user.account_reviewed_at = now
        user.flagged_reason = data.reason.strip()
    elif action == "suspend":
        user.review_status = "SUSPENDED"
        user.account_approval_status = "SUSPENDED"
        user.email_admin_approved = False
        user.risk_level = "SUSPENDED"
        user.is_active = False
        user.account_reviewed_at = now
        user.flagged_reason = data.reason.strip()
    elif action == "flag":
        user.review_status = "UNDER_ADMIN_REVIEW"
        user.account_reviewed_at = now
        user.flagged_reason = data.reason.strip()
        update_user_risk(user)
    elif action == "confirm_fraud":
        user.fraudulent_request_count = (user.fraudulent_request_count or 0) + 1
        user.review_status = "SUSPENDED"
        user.account_approval_status = "SUSPENDED"
        user.email_admin_approved = False
        user.is_active = False
        user.account_reviewed_at = now
        user.flagged_reason = data.reason.strip()
        update_user_risk(user)
    elif action == "confirm_violation":
        user.confirmed_policy_violations = (user.confirmed_policy_violations or 0) + 1
        user.review_status = "NOT_REQUIRED"
        user.account_reviewed_at = now
        user.flagged_reason = data.reason.strip()
        update_user_risk(user)
    elif action == "restore":
        user.is_active = True
        user.review_status = "APPROVED"
        user.account_approval_status = "APPROVED"
        user.email_admin_approved = user.email_verification_status in ("EMAIL_REVIEWED", "EMAIL_VERIFIED", "EMAIL_VERIFIED_MANUALLY")
        user.account_reviewed_at = now
        user.flagged_reason = None
        update_user_risk(user)

    db.add(AccountAuditLog(
        actor_user_id=current_user.id,
        target_user_id=user.id,
        action=action.upper(),
        reason=data.reason.strip(),
        created_at=now,
    ))
    db.commit()
    db.refresh(user)

    return {
        "success": True,
        "user_id": user.id,
        "action": action,
        "is_verified": user.is_verified,
        "is_active": user.is_active,
        "risk_level": user.risk_level,
        "review_status": user.review_status,
        "notification_delivery": None,
    }


@router.post("/accounts/{user_id}/email-review")
def review_account_email(
    user_id: int,
    data: EmailReviewDecisionInput,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_admin(current_user)
    user = db.query(User).filter(
        User.id == user_id,
        User.role.in_(["donor", "requester"]),
    ).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")

    now = datetime.now(timezone.utc)
    status_map = {
        "review_pending": "EMAIL_REVIEW_PENDING",
        "reviewed": "EMAIL_REVIEWED",
        "verified_manually": "EMAIL_VERIFIED_MANUALLY",
        "rejected": "EMAIL_REVIEW_REJECTED",
    }
    user.email_verification_status = status_map[data.action]
    user.email_review_method = data.method.strip() if data.method and data.method.strip() else None
    user.email_reviewed_at = now if data.action != "review_pending" else None
    user.email_reviewed_by = current_user.id if data.action != "review_pending" else None
    user.email_review_note = data.evidence_note.strip() or data.reason.strip() or None
    user.email_admin_approved = data.action in ("reviewed", "verified_manually")
    user.is_verified = data.action == "verified_manually"
    if data.action == "verified_manually":
        user.email_verified_at = now
    elif data.action == "rejected":
        user.email_verified_at = None

    db.add(AccountAuditLog(
        actor_user_id=current_user.id,
        target_user_id=user.id,
        action=f"EMAIL_{data.action.upper()}",
        reason=(data.reason or data.evidence_note or "Email review recorded.").strip(),
        created_at=now,
    ))
    db.commit()
    return {
        "success": True,
        "email_verification_status": user.email_verification_status,
        "email_verified_at": user.email_verified_at,
        "email_review_method": user.email_review_method,
        "email_reviewed_at": user.email_reviewed_at,
        "email_reviewed_by": user.email_reviewed_by,
        "email_review_note": user.email_review_note,
    }


@router.post("/accounts/{user_id}/request-information")
def request_account_information(
    user_id: int,
    data: AccountInformationRequestInput,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_admin(current_user)
    user = db.query(User).filter(User.id == user_id, User.role.in_(["donor", "requester"])).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")
    now = datetime.now(timezone.utc)
    user.account_approval_status = "PENDING"
    user.review_status = "NEEDS_INFORMATION"
    user.profile_completion_status = "NEEDS_INFORMATION"
    user.account_information_request = data.message.strip()
    user.account_information_submitted_at = None
    db.add(AccountAuditLog(
        actor_user_id=current_user.id,
        target_user_id=user.id,
        action="REQUEST_INFORMATION",
        reason=data.message.strip(),
        created_at=now,
    ))
    db.add(Notification(
        recipient_user_id=user.id,
        request_id=None,
        notification_type="account_information_request",
        title="Additional information requested",
        message=data.message.strip(),
        is_read=False,
    ))
    db.commit()
    return {"success": True, "information_request": user.account_information_request}


@router.post("/accounts/{user_id}/initiate-recovery")
def initiate_account_recovery(
    user_id: int,
    data: RecoveryInitiateInput,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_admin(current_user)
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")
    now = datetime.now(timezone.utc)
    raw_token = secrets.token_urlsafe(32)
    user.reset_token = verification_token_hash(raw_token)
    user.reset_token_expires_at = now + timedelta(minutes=30)
    db.add(AccountAuditLog(
        actor_user_id=current_user.id,
        target_user_id=user.id,
        action="INITIATE_PASSWORD_RECOVERY",
        reason=data.reason.strip(),
        created_at=now,
    ))
    db.commit()
    return {
        "success": True,
        "reset_token": raw_token,
        "expires_at": user.reset_token_expires_at,
        "message": "Short-lived recovery token created. Deliver it only through an independently verified contact method.",
    }


@router.get("/accounts/{user_id}")
def get_account_details(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_admin(current_user)
    user = db.query(User).filter(User.id == user_id).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found")

    profile = db.query(DonorProfile).filter(DonorProfile.user_id == user.id).first()
    requests = db.query(BloodRequest).filter(
        BloodRequest.requester_id == user.id
    ).order_by(BloodRequest.created_at.desc()).limit(100).all()
    participations = db.query(DonationParticipation).filter(
        (DonationParticipation.donor_user_id == user.id)
        | (DonationParticipation.requester_user_id == user.id)
    ).order_by(DonationParticipation.created_at.desc()).limit(100).all()
    request_ids = {item.id for item in requests}
    request_ids.update(item.request_id for item in participations)
    if request_ids:
        related_requests = db.query(BloodRequest).filter(
            BloodRequest.id.in_(request_ids)
        ).order_by(BloodRequest.created_at.desc()).all()
    else:
        related_requests = []
    requests = related_requests
    donation_records = db.query(DonationRecord).filter(
        DonationRecord.donor_user_id == user.id
    ).order_by(DonationRecord.created_at.desc()).limit(100).all()
    certificates = db.query(Certificate).filter(
        Certificate.donor_user_id == user.id
    ).order_by(Certificate.created_at.desc()).limit(100).all()
    participation_ids = [item.id for item in participations]
    verifications = (
        db.query(DonationVerification)
        .filter(DonationVerification.participation_id.in_(participation_ids))
        .order_by(DonationVerification.created_at.desc())
        .all()
        if participation_ids else []
    )
    request_ids = [item.id for item in requests]
    notification_query = db.query(Notification).filter(
        (Notification.recipient_user_id == user.id)
        | (Notification.request_id.in_(request_ids) if request_ids else False)
    )
    notifications = notification_query.order_by(Notification.created_at.desc()).limit(200).all()
    account_audit = db.query(AccountAuditLog).filter(
        AccountAuditLog.target_user_id == user.id
    ).order_by(AccountAuditLog.created_at.desc()).limit(100).all()

    def request_data(item: BloodRequest) -> dict:
        return {
            "id": item.id,
            "requester_id": item.requester_id,
            "blood_group": item.blood_group,
            "component_type": item.component_type,
            "component_types": item.component_types,
            "current_search_radius_km": item.current_search_radius_km,
            "units_required": item.units_required,
            "units_fulfilled": item.units_fulfilled,
            "hospital_name": item.hospital_name,
            "city": item.city,
            "urgency": item.urgency,
            "status": item.status,
            "created_at": item.created_at,
            "expires_at": item.expires_at,
        }

    return {
        "account": {
            "id": user.id,
            "full_name": user.full_name,
            "email": user.email,
            "phone": user.phone,
            "date_of_birth": user.date_of_birth,
            "gender": user.gender,
            "state": user.state,
            "district": user.district,
            "city": user.city,
            "pin_code": user.pin_code,
            "role": user.role,
            "is_active": user.is_active,
            "is_verified": user.is_verified,
            "account_approval_status": user.account_approval_status,
            "review_status": user.review_status,
            "profile_completion_status": user.profile_completion_status,
            "email_verification_status": user.email_verification_status,
            "email_verified_at": user.email_verified_at,
            "email_review_method": user.email_review_method,
            "email_reviewed_at": user.email_reviewed_at,
            "email_reviewed_by": user.email_reviewed_by,
            "email_review_note": user.email_review_note,
            "registration_reference": user.registration_reference,
            "created_at": user.created_at,
            "account_reviewed_at": user.account_reviewed_at,
        },
        "donor_profile": ({
            "id": profile.id,
            "blood_group": profile.blood_group,
            "phone": profile.phone,
            "address": profile.address,
            "date_of_birth": profile.date_of_birth,
            "gender": profile.gender,
            "state": profile.state,
            "district": profile.district,
            "pin_code": profile.pin_code,
            "city": profile.city,
            "locality": profile.locality,
            "latitude": profile.latitude,
            "longitude": profile.longitude,
            "is_available": profile.is_available,
            "availability_status": profile.availability_status,
            "emergency_available": profile.emergency_available,
            "discovery_consent": profile.discovery_consent,
            "preferred_contact_method": profile.preferred_contact_method,
            "last_donation_date": profile.last_donation_date,
            "created_at": profile.created_at,
            "updated_at": profile.updated_at,
        } if profile else None),
        "blood_requests": [request_data(item) for item in requests],
        "responses": [{
            "id": item.id,
            "request_id": item.request_id,
            "donor_user_id": item.donor_user_id,
            "status": item.status,
            "accepted_at": item.accepted_at,
            "declined_at": item.declined_at,
            "created_at": item.created_at,
            "updated_at": item.updated_at,
        } for item in participations],
        "donation_history": [{
            "id": item.id,
            "request_id": item.request_id,
            "blood_group": item.blood_group,
            "units_donated": item.units_donated,
            "donation_date": item.donation_date,
            "hospital_name": item.hospital_name,
            "hospital_location": item.hospital_location,
            "verification_status": item.verification_status,
            "verification_timestamp": item.verification_timestamp,
        } for item in donation_records],
        "certificates": [{
            "id": item.id,
            "certificate_number": item.certificate_number,
            "donation_date": item.donation_date,
            "hospital_name": item.hospital_name,
            "blood_group": item.blood_group,
            "units_donated": item.units_donated,
            "status": item.status,
            "verification_status": item.verification_status,
            "issued_at": item.issued_at,
            "revoked_at": item.revoked_at,
            "revocation_reason": item.revocation_reason,
        } for item in certificates],
        "notifications": [{
            "id": item.id,
            "request_id": item.request_id,
            "notification_type": item.notification_type,
            "title": item.title,
            "delivery_channel": item.delivery_channel,
            "delivery_status": item.delivery_status,
            "delivery_attempts": item.delivery_attempts,
            "sent_at": item.sent_at,
            "delivered_at": item.delivered_at,
            "failed_at": item.failed_at,
            "failure_reason": item.failure_reason,
            "created_at": item.created_at,
        } for item in notifications],
        "verification_records": [{
            "id": item.id,
            "participation_id": item.participation_id,
            "verifier_user_id": item.verifier_user_id,
            "outcome": item.outcome,
            "units_verified": item.units_verified,
            "verification_notes": item.verification_notes,
            "created_at": item.created_at,
        } for item in verifications],
        "account_audit": account_audit,
    }


@router.get("/accounts/{user_id}/audit")
def get_account_audit_history(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_admin(current_user)
    return (
        db.query(AccountAuditLog)
        .filter(AccountAuditLog.target_user_id == user_id)
        .order_by(AccountAuditLog.created_at.desc())
        .all()
    )


@router.post("/backup")
def trigger_backup(
    current_user: User = Depends(get_current_user)
):
    """
    Trigger an immediate ACID-compliant database backup archive.
    Authorized for admin role only.
    """
    if current_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges required to trigger database backups."
        )

    try:
        if engine is not None and engine.dialect.name != "sqlite":
            return {
                "success": False,
                "message": "A PostgreSQL backup was not executed. Use the deployment provider's verified backup/PITR procedure.",
                "backup_file": None,
            }
        backup_path = perform_database_backup()
        return {
            "success": True,
            "message": "Database backup created successfully.",
            "backup_file": backup_path
        }
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Backup operation failed: {str(exc)}"
        )


# --------------------------------------------------
# DONATION VERIFICATION QUEUE (Requirement 3)
# --------------------------------------------------

@router.get(
    "/donation-verifications",
    response_model=List[AdminDonationQueueItem]
)
def get_donation_verification_queue(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Retrieve all donations awaiting admin review and approval.
    Displays donor info, requester confirmation, discrepancies, and timestamps.
    """
    if current_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges required to view the donation verification queue."
        )
    return get_admin_verification_queue_items(db)


@router.post(
    "/donation-verifications/{participation_id}/decision"
)
def submit_admin_decision(
    participation_id: int,
    data: AdminDecisionInput,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Admin actions:
      1. APPROVE DONATION (Generates official e-certificate; requires requester confirmation)
      2. REJECT DONATION
      3. REQUEST CLARIFICATION
    """
    if current_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges required to process donation approvals."
        )

    return admin_process_donation_decision(
        db=db,
        participation_id=participation_id,
        admin_user=current_user,
        decision=data.decision,
        admin_notes=data.admin_notes
    )


@router.get(
    "/donation-verifications/{participation_id}/audit-trail",
    response_model=List[AuditLogResponse]
)
def get_donation_audit_trail(
    participation_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    View complete chronological audit log for a donation record.
    """
    if current_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges required to inspect audit logs."
        )
    return get_participation_audit_trail(db, participation_id)


@router.post(
    "/certificates/{certificate_id}/revoke"
)
def revoke_certificate_admin(
    certificate_id: int,
    data: CertificateRevokeInput,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Authorized administrator revokes an issued certificate.
    """
    if current_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges required to revoke certificates."
        )

    cert = admin_revoke_certificate(
        db=db,
        certificate_id=certificate_id,
        admin_user=current_user,
        revocation_reason=data.revocation_reason
    )
    return {
        "success": True,
        "message": f"Certificate #{cert.certificate_number} has been revoked.",
        "status": cert.status,
        "revoked_at": cert.revoked_at,
        "reason": cert.revocation_reason
    }


# --------------------------------------------------
# ADMIN OVERVIEW & REQUEST MODERATION
# --------------------------------------------------

@router.get("/overview")
def get_admin_overview(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Platform statistics for the Admin Dashboard (without exposing private PII).
    """
    if current_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges required to view platform statistics."
        )

    total_users = db.query(User).filter(User.is_active.is_(True)).count()
    total_donors = db.query(DonorProfile).count()
    available_donors = db.query(DonorProfile).filter(DonorProfile.is_available.is_(True)).count()

    total_requests = db.query(BloodRequest).count()
    open_requests = db.query(BloodRequest).filter(BloodRequest.status == "open").count()
    matched_requests = db.query(BloodRequest).filter(BloodRequest.status == "matched").count()
    fulfilled_requests = db.query(BloodRequest).filter(BloodRequest.status == "fulfilled").count()
    cancelled_requests = db.query(BloodRequest).filter(BloodRequest.status == "cancelled").count()

    pending_participations = db.query(DonationParticipation).filter(DonationParticipation.status == "PENDING").count()
    accepted_participations = db.query(DonationParticipation).filter(
        DonationParticipation.status.in_(["ACCEPTED", "DONATION_REPORTED", "REQUESTER_CONFIRMED", "VERIFICATION_PENDING"])
    ).count()
    pending_verifications = db.query(DonationParticipation).filter(
        DonationParticipation.status.in_(["DONATION_REPORTED", "REQUESTER_CONFIRMED", "CLARIFICATION_REQUIRED", "VERIFICATION_PENDING"])
    ).count()

    completed_donations = db.query(DonationRecord).count()
    issued_certificates = db.query(Certificate).filter(Certificate.status == "ISSUED").count()
    revoked_certificates = db.query(Certificate).filter(Certificate.status == "REVOKED").count()

    return {
        "total_users": total_users,
        "total_donors": total_donors,
        "available_donors": available_donors,
        "total_requests": total_requests,
        "open_requests": open_requests,
        "matched_requests": matched_requests,
        "fulfilled_requests": fulfilled_requests,
        "cancelled_requests": cancelled_requests,
        "pending_participations": pending_participations,
        "accepted_participations": accepted_participations,
        "pending_verifications": pending_verifications,
        "completed_donations": completed_donations,
        "issued_certificates": issued_certificates,
        "revoked_certificates": revoked_certificates,
    }


@router.get("/requests")
def list_requests_for_admin(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    List blood requests for admin moderation (privacy-safe: hides private phones).
    """
    if current_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges required to moderate blood requests."
        )

    requests = (
        db.query(BloodRequest)
        .order_by(BloodRequest.created_at.desc())
        .limit(100)
        .all()
    )

    items = []
    for req in requests:
        requester = db.query(User).filter(User.id == req.requester_id).first()
        accepted_count = db.query(DonationParticipation).filter(
            DonationParticipation.request_id == req.id,
            DonationParticipation.status.in_(["ACCEPTED", "DONATION_REPORTED", "REQUESTER_CONFIRMED", "COMPLETED"])
        ).count()
        pending_count = db.query(DonationParticipation).filter(
            DonationParticipation.request_id == req.id,
            DonationParticipation.status == "PENDING"
        ).count()
        delivered_notification_count = db.query(Notification).filter(
            Notification.request_id == req.id,
            Notification.notification_type == "blood_request_match",
            Notification.delivery_status == "DELIVERED",
        ).count()
        failed_notification_count = db.query(Notification).filter(
            Notification.request_id == req.id,
            Notification.notification_type == "blood_request_match",
            Notification.delivery_status == "FAILED",
        ).count()
        items.append({
            "id": req.id,
            "requester_id": req.requester_id,
            "requester_name": requester.full_name if requester else f"Requester #{req.requester_id}",
            "blood_group": req.blood_group,
            "component_types": req.component_types,
            "current_search_radius_km": req.current_search_radius_km,
            "units_required": req.units_required,
            "units_fulfilled": getattr(req, "units_fulfilled", 0) or 0,
            "hospital_name": req.hospital_name,
            "city": req.city,
            "locality": req.locality,
            "urgency": req.urgency,
            "status": req.status,
            "accepted_count": accepted_count,
            "pending_count": pending_count,
            "delivered_notification_count": delivered_notification_count,
            "failed_notification_count": failed_notification_count,
            "created_at": req.created_at,
        })
    return items


@router.patch("/requests/{request_id}/moderate")
def moderate_blood_request(
    request_id: int,
    data: AdminRequestModerateInput,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Admin moderation action to cancel inappropriate/spam requests or reopen cancelled ones.
    """
    if current_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges required to moderate requests."
        )

    req = db.query(BloodRequest).filter(BloodRequest.id == request_id).first()
    if not req:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Blood request not found."
        )

    now_utc = datetime.now(timezone.utc)
    if data.action == "cancel":
        if req.status == "fulfilled":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Cannot cancel an already fulfilled blood request."
            )
        req.status = "cancelled"
        req.updated_at = now_utc
        db.query(DonationParticipation).filter(
            DonationParticipation.request_id == req.id,
            DonationParticipation.status == "PENDING"
        ).update({
            DonationParticipation.status: "CANCELLED",
            DonationParticipation.cancelled_at: now_utc
        })
        upsert_notification(
            db=db,
            recipient_user_id=req.requester_id,
            request_id=req.id,
            notification_type="admin_request_moderated",
            title=f"Request #{req.id} Closed by Moderation",
            message=f"Administrator closed blood request #{req.id}. Reason: {data.reason.strip()}"
        )
    else:
        req.status = "open"
        req.updated_at = now_utc

    db.commit()
    db.refresh(req)
    return {
        "success": True,
        "request_id": req.id,
        "status": req.status,
        "message": f"Blood request #{req.id} updated to {req.status}."
    }
