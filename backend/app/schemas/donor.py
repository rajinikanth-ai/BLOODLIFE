from datetime import date
from typing import Literal, Optional
from pydantic import BaseModel, ConfigDict, Field


BloodGroup = Literal[
    "A+", "A-", "B+", "B-",
    "AB+", "AB-", "O+", "O-"
]


class DonorProfileCreate(BaseModel):
    blood_group: BloodGroup
    full_name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    phone: Optional[str] = Field(default=None, max_length=20)
    profile_photo_url: Optional[str] = Field(default=None, max_length=500)
    address: Optional[str] = Field(default=None, max_length=300)
    preferred_contact_method: Optional[Literal["phone", "sms", "email"]] = None
    emergency_available: bool = False
    availability_status: Literal["AVAILABLE", "TEMPORARILY_UNAVAILABLE", "PERMANENTLY_UNAVAILABLE"] = "AVAILABLE"
    city: str = Field(min_length=2, max_length=100)
    locality: Optional[str] = Field(default=None, max_length=150)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)
    discovery_consent: bool = False
    last_donation_date: Optional[date] = None
    date_of_birth: Optional[date] = None
    gender: Optional[str] = Field(default=None, max_length=30)
    state: Optional[str] = Field(default=None, max_length=100)
    district: Optional[str] = Field(default=None, max_length=100)
    pin_code: Optional[str] = Field(default=None, max_length=20)


class DonorProfileUpdate(BaseModel):
    blood_group: Optional[BloodGroup] = None
    full_name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    phone: Optional[str] = Field(default=None, max_length=20)
    profile_photo_url: Optional[str] = Field(default=None, max_length=500)
    address: Optional[str] = Field(default=None, max_length=300)
    preferred_contact_method: Optional[Literal["phone", "sms", "email"]] = None
    emergency_available: Optional[bool] = None
    availability_status: Optional[Literal["AVAILABLE", "TEMPORARILY_UNAVAILABLE", "PERMANENTLY_UNAVAILABLE"]] = None
    city: Optional[str] = Field(default=None, min_length=2, max_length=100)
    locality: Optional[str] = Field(default=None, max_length=150)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)
    discovery_consent: Optional[bool] = None
    is_available: Optional[bool] = None
    last_donation_date: Optional[date] = None
    date_of_birth: Optional[date] = None
    gender: Optional[str] = Field(default=None, max_length=30)
    state: Optional[str] = Field(default=None, max_length=100)
    district: Optional[str] = Field(default=None, max_length=100)
    pin_code: Optional[str] = Field(default=None, max_length=20)


class AvailabilityUpdate(BaseModel):
    is_available: bool
    availability_status: Optional[Literal["AVAILABLE", "TEMPORARILY_UNAVAILABLE", "PERMANENTLY_UNAVAILABLE"]] = None


class DonorProfileResponse(BaseModel):
    id: int
    user_id: int
    full_name: Optional[str] = None
    email: Optional[str] = None
    blood_group: BloodGroup
    phone: Optional[str] = None
    profile_photo_url: Optional[str] = None
    address: Optional[str] = None
    preferred_contact_method: Optional[str] = None
    emergency_available: bool = False
    availability_status: str = "AVAILABLE"
    profile_completion_percentage: int = 0
    verified_contact_status: str = "UNVERIFIED"
    eligibility_status: str = "ELIGIBILITY_UNKNOWN"
    city: str
    locality: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    is_available: bool
    discovery_consent: bool
    last_donation_date: Optional[date] = None
    date_of_birth: Optional[date] = None
    gender: Optional[str] = None
    state: Optional[str] = None
    district: Optional[str] = None
    pin_code: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class NearbyDonorResponse(BaseModel):
    id: int
    blood_group: BloodGroup
    city: str
    locality: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    is_available: bool
    is_verified: bool = False
    distance_km: Optional[float] = None

    model_config = ConfigDict(from_attributes=True)
