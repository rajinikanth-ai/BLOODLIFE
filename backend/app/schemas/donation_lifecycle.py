from datetime import date, datetime
from typing import Literal, Optional, Any
from pydantic import BaseModel, ConfigDict, Field

ParticipationStatus = Literal[
    "PENDING",
    "ACCEPTED",
    "DECLINED",
    "DONATION_REPORTED",
    "REQUESTER_CONFIRMED",
    "REQUESTER_REJECTED",
    "VERIFICATION_PENDING",
    "ADMIN_APPROVED",
    "ADMIN_REJECTED",
    "CLARIFICATION_REQUIRED",
    "COMPLETED",
    "CANCELLED",
    "EXPIRED",
    "CERTIFICATE_ISSUED",
    "CERTIFICATE_REVOKED"
]


class RequestSummary(BaseModel):
    id: int
    requester_name: str
    patient_name: Optional[str] = None
    blood_group: str
    component_types: list[str] = Field(default_factory=list)
    units_required: int
    units_fulfilled: int
    hospital_name: str
    city: str
    locality: Optional[str] = None
    urgency: str
    status: str
    required_date: Optional[date] = None
    requester_phone: Optional[str] = None
    requester_email: Optional[str] = None
    notes: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class DonationParticipationResponse(BaseModel):
    id: int
    request_id: int
    donor_id: int
    donor_user_id: int
    status: ParticipationStatus
    accepted_at: Optional[datetime] = None
    declined_at: Optional[datetime] = None
    expired_at: Optional[datetime] = None
    donation_reported_at: Optional[datetime] = None
    donation_date: Optional[date] = None
    units_donated: int = 1
    hospital_name: Optional[str] = None
    hospital_location: Optional[str] = None
    proof_reference: Optional[str] = None
    donor_notes: Optional[str] = None

    # Requester confirmation fields
    requester_user_id: Optional[int] = None
    requester_confirmation_status: Optional[str] = None
    requester_confirmed_at: Optional[datetime] = None
    requester_confirmed_date: Optional[date] = None
    requester_confirmed_units: Optional[int] = None
    requester_rejection_reason: Optional[str] = None
    requester_notes: Optional[str] = None

    # Admin verification fields
    admin_user_id: Optional[int] = None
    admin_decision: Optional[str] = None
    admin_decision_at: Optional[datetime] = None
    admin_notes: Optional[str] = None
    clarification_requested_at: Optional[datetime] = None
    clarification_notes: Optional[str] = None

    # Discrepancy flags
    has_discrepancy: bool = False
    discrepancy_details: Optional[str] = None

    verified_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    cancelled_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime

    # Display / enrichment fields
    contact_exchange_unlocked: bool = False
    donor_name: Optional[str] = None
    donor_blood_group: Optional[str] = None
    donor_phone: Optional[str] = None
    donor_email: Optional[str] = None
    donor_city: Optional[str] = None
    donor_locality: Optional[str] = None
    donor_is_available: Optional[bool] = None
    requester_phone: Optional[str] = None
    requester_email: Optional[str] = None
    request: Optional[RequestSummary] = None

    model_config = ConfigDict(from_attributes=True)


class ContactExchangeResponse(BaseModel):
    participation_id: int
    request_id: int
    status: ParticipationStatus
    accepted_at: Optional[datetime] = None
    contact_exchange_unlocked: bool = True
    donor_name: str
    donor_phone: Optional[str] = None
    donor_email: Optional[str] = None
    donor_blood_group: Optional[str] = None
    donor_city: Optional[str] = None
    donor_locality: Optional[str] = None
    donor_is_available: Optional[bool] = None
    requester_name: str
    requester_phone: Optional[str] = None
    requester_email: Optional[str] = None
    patient_name: Optional[str] = None
    hospital_name: str
    hospital_address: str
    required_date: Optional[date] = None
    notes: Optional[str] = None


class DonationReportInput(BaseModel):
    donation_date: date
    hospital_name: str = Field(min_length=2, max_length=200)
    hospital_location: str = Field(min_length=2, max_length=200)
    units_donated: int = Field(default=1, ge=1, le=10)
    proof_reference: Optional[str] = Field(default=None, max_length=200)
    donor_notes: Optional[str] = Field(default=None, max_length=500)


class RequesterConfirmationInput(BaseModel):
    confirmation: Literal["CONFIRM", "REJECT"]
    confirmed_date: Optional[date] = None
    confirmed_units: Optional[int] = Field(default=None, ge=1, le=10)
    rejection_reason: Optional[str] = Field(default=None, max_length=500)
    notes: Optional[str] = Field(default=None, max_length=500)


class AdminDecisionInput(BaseModel):
    decision: Literal["APPROVE", "REJECT", "REQUEST_CLARIFICATION"]
    admin_notes: str = Field(min_length=3, max_length=500)


class CertificateRevokeInput(BaseModel):
    revocation_reason: str = Field(min_length=5, max_length=500)


class AdminDonationQueueItem(BaseModel):
    participation_id: int
    request_id: int
    status: str
    donor_user_id: int
    donor_name: str
    donor_email: Optional[str] = None
    donor_blood_group: Optional[str] = None
    requester_user_id: int
    requester_name: str
    requester_email: Optional[str] = None
    hospital_name: str
    hospital_location: str
    donor_reported_date: Optional[date] = None
    donor_reported_units: int = 1
    donor_proof_reference: Optional[str] = None
    donor_notes: Optional[str] = None
    donation_reported_at: Optional[datetime] = None
    requester_confirmation_status: Optional[str] = None
    requester_confirmed_date: Optional[date] = None
    requester_confirmed_units: Optional[int] = None
    requester_confirmed_at: Optional[datetime] = None
    requester_rejection_reason: Optional[str] = None
    requester_notes: Optional[str] = None
    has_discrepancy: bool = False
    discrepancy_details: Optional[str] = None
    admin_decision: Optional[str] = None
    admin_notes: Optional[str] = None
    admin_decision_at: Optional[datetime] = None
    certificate_id: Optional[int] = None
    certificate_number: Optional[str] = None
    certificate_status: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class AuditLogResponse(BaseModel):
    id: int
    participation_id: int
    request_id: Optional[int] = None
    performed_by_name: str
    performed_by_role: str
    action: str
    decision: Optional[str] = None
    reason_or_notes: Optional[str] = None
    previous_status: Optional[str] = None
    updated_status: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class DonationVerificationInput(BaseModel):
    outcome: Literal["VERIFIED", "REJECTED"]
    units_verified: int = Field(default=1, ge=1, le=10)
    verification_notes: Optional[str] = Field(default=None, max_length=500)


class DonationRecordResponse(BaseModel):
    id: int
    participation_id: Optional[int] = None
    request_id: Optional[int] = None
    donor_id: int
    donor_user_id: int
    donor_name: str
    blood_group: str
    units_donated: int
    donation_date: date
    hospital_name: str
    hospital_location: str
    verification_status: str
    verifier_name: str
    verifier_role: str
    verification_timestamp: datetime
    verification_notes: Optional[str] = None
    certificate_issued: bool
    certificate_id: Optional[int] = None
    certificate_number: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class CertificateResponse(BaseModel):
    id: int
    certificate_number: str
    verification_code: str
    donor_name: str
    donation_date: date
    hospital_name: str
    hospital_location: str
    blood_group: Optional[str] = None
    verification_status: str
    issued_at: datetime
    verification_url: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class PublicCertificateVerifyResponse(BaseModel):
    certificate_number: str
    donor_name: str
    donation_date: date
    hospital_name: str
    hospital_location: str
    blood_group: Optional[str] = None
    units_donated: int = 1
    status: str = "ISSUED"  # "ISSUED" or "REVOKED"
    verification_status: str
    issued_at: datetime
    issuer: str = "BloodLife Voluntary Donor Recognition System"
    is_valid: bool = True
    revoked_at: Optional[datetime] = None
    disclaimer: str = (
        "This e-certificate recognizes voluntary blood donor contribution through the BloodLife network. "
        "It is not an official hospital blood bank medical release form."
    )

    model_config = ConfigDict(from_attributes=True)


class DeferralPolicyResponse(BaseModel):
    deferral_days: int
    description: str
    next_eligible_date: Optional[date] = None
    is_currently_eligible: bool = True
    days_remaining: int = 0


class DeferralPolicyUpdate(BaseModel):
    deferral_days: int = Field(ge=0, le=365)
    description: Optional[str] = Field(default=None, max_length=255)


class NotificationDetailedResponse(BaseModel):
    id: int
    recipient_user_id: int
    request_id: Optional[int] = None
    notification_type: str
    title: str
    message: str
    is_read: bool
    created_at: datetime
    read_at: Optional[datetime] = None
    delivery_channel: str = "IN_APP"
    delivery_status: str = "DELIVERED"
    delivery_attempts: int = 1
    sent_at: Optional[datetime] = None
    delivered_at: Optional[datetime] = None
    failed_at: Optional[datetime] = None
    failure_reason: Optional[str] = None
    request: Optional[RequestSummary] = None
    participation_id: Optional[int] = None
    participation_status: Optional[str] = None
    requester_phone: Optional[str] = None
    requester_email: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)
