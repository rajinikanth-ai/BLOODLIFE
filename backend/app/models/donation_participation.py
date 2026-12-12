from datetime import datetime, timezone
from sqlalchemy import (
    Column,
    Integer,
    String,
    Date,
    DateTime,
    ForeignKey,
    CheckConstraint,
    UniqueConstraint
)
from app.db.database import Base


class DonationParticipation(Base):
    __tablename__ = "donation_participations"

    __table_args__ = (
        CheckConstraint(
            "status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'DONATION_REPORTED', 'REQUESTER_CONFIRMED', 'REQUESTER_REJECTED', 'VERIFICATION_PENDING', 'ADMIN_APPROVED', 'ADMIN_REJECTED', 'CLARIFICATION_REQUIRED', 'COMPLETED', 'CANCELLED', 'EXPIRED', 'CERTIFICATE_ISSUED', 'CERTIFICATE_REVOKED')",
            name="check_participation_status"
        ),
        UniqueConstraint(
            "request_id",
            "donor_id",
            name="uq_request_donor_participation"
        ),
    )

    id = Column(Integer, primary_key=True, index=True)

    request_id = Column(
        Integer,
        ForeignKey("blood_requests.id", ondelete="CASCADE"),
        nullable=False,
        index=True
    )

    donor_id = Column(
        Integer,
        ForeignKey("donor_profiles.id", ondelete="CASCADE"),
        nullable=False,
        index=True
    )

    donor_user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True
    )

    status = Column(
        String(30),
        nullable=False,
        default="PENDING",
        index=True
    )

    accepted_at = Column(DateTime(timezone=True), nullable=True)
    declined_at = Column(DateTime(timezone=True), nullable=True)
    expired_at = Column(DateTime(timezone=True), nullable=True)
    donation_reported_at = Column(DateTime(timezone=True), nullable=True)

    donation_date = Column(Date, nullable=True)
    units_donated = Column(Integer, nullable=False, default=1)
    hospital_name = Column(String(200), nullable=True)
    hospital_location = Column(String(200), nullable=True)
    proof_reference = Column(String(200), nullable=True)
    donor_notes = Column(String(500), nullable=True)

    # Requester Confirmation (Mandatory Stage 1)
    requester_user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True
    )
    requester_confirmation_status = Column(String(30), nullable=True)  # CONFIRMED or REJECTED
    requester_confirmed_at = Column(DateTime(timezone=True), nullable=True)
    requester_confirmed_date = Column(Date, nullable=True)
    requester_confirmed_units = Column(Integer, nullable=True)
    requester_rejection_reason = Column(String(500), nullable=True)
    requester_notes = Column(String(500), nullable=True)

    # Admin Verification & Approval (Mandatory Stage 2)
    admin_user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True
    )
    admin_decision = Column(String(30), nullable=True)  # APPROVED, REJECTED, CLARIFICATION_REQUESTED
    admin_decision_at = Column(DateTime(timezone=True), nullable=True)
    admin_notes = Column(String(500), nullable=True)
    clarification_requested_at = Column(DateTime(timezone=True), nullable=True)
    clarification_notes = Column(String(500), nullable=True)

    verified_at = Column(DateTime(timezone=True), nullable=True)
    completed_at = Column(DateTime(timezone=True), nullable=True)
    cancelled_at = Column(DateTime(timezone=True), nullable=True)

    created_at = Column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False
    )

    updated_at = Column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False
    )
