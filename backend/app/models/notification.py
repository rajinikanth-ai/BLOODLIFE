
from datetime import datetime, timezone

from sqlalchemy import (
    Column,
    Integer,
    String,
    Text,
    Boolean,
    DateTime,
    ForeignKey,
    UniqueConstraint
)

from app.db.database import Base


class Notification(Base):
    __tablename__ = "notifications"

    __table_args__ = (
        UniqueConstraint(
            "request_id",
            "recipient_user_id",
            "notification_type",
            name="uq_request_recipient_notification"
        ),
    )

    id = Column(
        Integer,
        primary_key=True,
        index=True
    )

    recipient_user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True
    )

    request_id = Column(
        Integer,
        ForeignKey("blood_requests.id", ondelete="CASCADE"),
        nullable=True,
        index=True
    )

    notification_type = Column(
        String(50),
        nullable=False,
        default="blood_request_match"
    )

    title = Column(
        String(200),
        nullable=False
    )

    message = Column(
        Text,
        nullable=False
    )

    is_read = Column(
        Boolean,
        nullable=False,
        default=False
    )

    created_at = Column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc)
    )

    read_at = Column(
        DateTime(timezone=True),
        nullable=True
    )

    delivery_channel = Column(String(20), nullable=False, default="IN_APP")
    delivery_status = Column(String(20), nullable=False, default="DELIVERED", index=True)
    delivery_attempts = Column(Integer, nullable=False, default=1)
    sent_at = Column(
        DateTime(timezone=True),
        nullable=True,
        default=lambda: datetime.now(timezone.utc),
    )
    delivered_at = Column(
        DateTime(timezone=True),
        nullable=True,
        default=lambda: datetime.now(timezone.utc),
    )
    failed_at = Column(DateTime(timezone=True), nullable=True)
    failure_reason = Column(Text, nullable=True)
