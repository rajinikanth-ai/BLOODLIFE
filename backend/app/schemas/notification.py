
from datetime import datetime

from pydantic import BaseModel, ConfigDict


class NotificationResponse(BaseModel):
    id: int
    recipient_user_id: int
    request_id: int | None
    notification_type: str
    title: str
    message: str
    is_read: bool
    created_at: datetime
    read_at: datetime | None
    delivery_channel: str = "IN_APP"
    delivery_status: str = "DELIVERED"
    delivery_attempts: int = 1
    sent_at: datetime | None = None
    delivered_at: datetime | None = None
    failed_at: datetime | None = None
    failure_reason: str | None = None

    model_config = ConfigDict(from_attributes=True)


class NotificationPreferences(BaseModel):
    notification_account_updates: bool = True
    notification_request_updates: bool = True
    notification_match_updates: bool = True


class NotificationPreferencesUpdate(BaseModel):
    notification_account_updates: bool | None = None
    notification_request_updates: bool | None = None
    notification_match_updates: bool | None = None


class NotificationReadResponse(BaseModel):
    message: str
    notification: NotificationResponse
