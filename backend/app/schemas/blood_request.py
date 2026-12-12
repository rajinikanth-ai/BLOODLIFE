
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


# --------------------------------------------------
# COMMON TYPES
# --------------------------------------------------

BloodGroup = Literal[
    "A+", "A-", "B+", "B-",
    "AB+", "AB-", "O+", "O-"
]

Urgency = Literal["critical", "high", "normal"]

RequestStatus = Literal[
    "open", "matched", "fulfilled", "cancelled"
]

BloodComponent = Literal[
    "RED_BLOOD_CELLS",
    "PRBC",
    "PLATELETS",
    "PLASMA",
    "WHOLE_BLOOD",
    "CRYOPRECIPITATE",
]


# --------------------------------------------------
# CREATE BLOOD REQUEST
# --------------------------------------------------

class BloodRequestCreate(BaseModel):
    blood_group: BloodGroup

    component_type: BloodComponent = "RED_BLOOD_CELLS"
    component_types: list[BloodComponent] | None = Field(default=None, min_length=1, max_length=6)

    request_classification: Literal["EMERGENCY", "SCHEDULED"] = "EMERGENCY"

    units_required: int = Field(
        default=1,
        ge=1,
        le=20
    )

    hospital_name: str = Field(
        min_length=2,
        max_length=200
    )

    patient_name: str | None = Field(
        default=None,
        max_length=120
    )

    required_date: date | None = None

    contact_phone: str | None = Field(
        default=None,
        max_length=30
    )

    city: str = Field(
        min_length=2,
        max_length=100
    )

    locality: str | None = Field(
        default=None,
        max_length=150
    )

    latitude: float | None = Field(
        default=None,
        ge=-90,
        le=90
    )

    longitude: float | None = Field(
        default=None,
        ge=-180,
        le=180
    )

    urgency: Urgency = "high"

    notes: str | None = Field(
        default=None,
        max_length=500
    )

    @model_validator(mode="after")
    def validate_request_schedule(self):
        if self.component_types is None:
            self.component_types = [self.component_type]
        if not self.component_types:
            raise ValueError("Select at least one blood component.")
        if len(set(self.component_types)) != len(self.component_types):
            raise ValueError("Blood components must not be duplicated.")
        if "RED_BLOOD_CELLS" in self.component_types and "PRBC" in self.component_types:
            raise ValueError("Select either Red Blood Cells or PRBC, not both.")
        if self.request_classification == "SCHEDULED" and self.required_date is None:
            raise ValueError("A required date is required for scheduled blood requests.")
        if self.required_date is not None and self.required_date < date.today():
            raise ValueError("Required date cannot be in the past.")
        return self


# --------------------------------------------------
# UPDATE REQUEST STATUS
# --------------------------------------------------

class BloodRequestStatusUpdate(BaseModel):
    status: Literal[
        "matched", "fulfilled", "cancelled"
    ]
    cancellation_reason: str | None = Field(default=None, min_length=3, max_length=500)

    @model_validator(mode="after")
    def validate_cancellation_reason(self):
        if self.status == "cancelled" and (not self.cancellation_reason or not self.cancellation_reason.strip()):
            raise ValueError("A cancellation reason is required")
        return self


# --------------------------------------------------
# BLOOD REQUEST RESPONSE
# --------------------------------------------------

class BloodRequestResponse(BaseModel):
    id: int
    requester_id: int
    blood_group: BloodGroup
    component_type: str = "RED_BLOOD_CELLS"
    component_types: list[BloodComponent] = Field(default_factory=list)
    eligible_donor_count: int = 0
    delivered_notification_count: int = 0
    current_search_radius_km: int = 25
    request_classification: str = "EMERGENCY"
    expires_at: datetime | None = None
    units_required: int
    units_fulfilled: int = 0
    hospital_name: str
    patient_name: str | None = None
    required_date: date | None = None
    contact_phone: str | None = None
    city: str
    locality: str | None
    latitude: float | None
    longitude: float | None
    urgency: Urgency
    status: RequestStatus
    notes: str | None
    cancellation_reason: str | None = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


# --------------------------------------------------
# DONOR MATCH RESPONSE
# --------------------------------------------------

class DonorMatchResponse(BaseModel):
    donor_id: int
    blood_group: BloodGroup
    city: str
    locality: str | None
    distance_km: float | None
    eligibility_explanations: list[str] = Field(default_factory=list)
