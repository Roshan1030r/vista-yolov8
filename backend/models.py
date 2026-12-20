import re
from typing import Literal, Optional
from pydantic import BaseModel, Field, field_validator

SECURITY_QUESTIONS = (
    "What is your childhood nickname?",
    "What was the name of your first school?",
    "What is your favourite memorable place?",
    "What was your first pet's name?",
)

GMAIL_PATTERN = re.compile(r"^[a-zA-Z0-9](?:[a-zA-Z0-9._%+-]{0,62}[a-zA-Z0-9])?@gmail\.com$", re.IGNORECASE)


def validate_gmail_address(value: str) -> str:
    """Normalize and validate that an email is a valid Gmail address."""
    cleaned = value.strip().lower()
    if ".." in cleaned.split("@")[0]:
        raise ValueError("Please enter a valid Gmail address without consecutive dots.")
    if not GMAIL_PATTERN.match(cleaned):
        raise ValueError("Please enter a valid Gmail address (e.g., username@gmail.com).")
    return cleaned


class SignupRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=100)
    email: str
    password: str = Field(..., min_length=8, max_length=128)
    confirm_password: str = Field(..., min_length=8, max_length=128)
    security_question: Literal[
        "What is your childhood nickname?",
        "What was the name of your first school?",
        "What is your favourite memorable place?",
        "What was your first pet's name?",
    ]
    security_answer: str = Field(..., min_length=2, max_length=200)

    @field_validator("full_name")
    @classmethod
    def clean_full_name(cls, v: str) -> str:
        cleaned = " ".join(v.strip().split())
        if len(cleaned) < 2:
            raise ValueError("Full name must be at least 2 characters.")
        return cleaned

    @field_validator("email")
    @classmethod
    def check_gmail(cls, v: str) -> str:
        return validate_gmail_address(v)

    @field_validator("security_answer")
    @classmethod
    def clean_answer(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 2:
            raise ValueError("Security answer must be at least 2 characters.")
        return cleaned


class LoginRequest(BaseModel):
    email: str
    password: str = Field(..., min_length=1, max_length=128)
    remember_me: bool = False

    @field_validator("email")
    @classmethod
    def check_gmail(cls, v: str) -> str:
        return validate_gmail_address(v)


class UserPublic(BaseModel):
    id: str
    full_name: str
    email: str
    created_at: str


class AuthResponse(BaseModel):
    message: str
    user: UserPublic
    confirmation_required: bool = False


class ResendConfirmationRequest(BaseModel):
    email: str

    @field_validator("email")
    @classmethod
    def check_gmail(cls, v: str) -> str:
        return validate_gmail_address(v)


class CameraCreateRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    source_type: Literal["browser_webcam", "opencv_usb", "rtsp_ip"]
    source_uri: str = Field(..., min_length=1, max_length=300)
    zone: str = Field(..., min_length=2, max_length=80)


class CameraUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=80)
    source_type: Optional[Literal["browser_webcam", "opencv_usb", "rtsp_ip"]] = None
    source_uri: Optional[str] = Field(default=None, min_length=1, max_length=300)
    zone: Optional[str] = Field(default=None, min_length=2, max_length=80)
    is_active: Optional[int] = Field(default=None, ge=0, le=1)


class ViolationUpdateRequest(BaseModel):
    status: Literal["unreviewed", "confirmed", "dismissed"]


class FrameDetectionRequest(BaseModel):
    camera_id: str = Field(..., min_length=1, max_length=80)
    camera_name: str = Field(..., min_length=1, max_length=80)
    zone: str = Field(default="Workspace", max_length=80)
    image_base64: str = Field(..., min_length=20)
    hint_count: Optional[int] = Field(default=0, ge=0, le=50)
    confidence_threshold: Optional[float] = Field(default=None, ge=0.1, le=0.95)


class SettingsUpdateRequest(BaseModel):
    detection_mode: Optional[Literal["auto", "yolo_strict"]] = None
    model_path: Optional[str] = Field(default=None, min_length=1, max_length=260)
    confidence_threshold: Optional[float] = Field(default=None, ge=0.1, le=0.95)
    cooldown_seconds: Optional[int] = Field(default=None, ge=1, le=600)
    confirm_frames: Optional[int] = Field(default=None, ge=1, le=20)
    notifications_enabled: Optional[bool] = None
    sound_alerts_enabled: Optional[bool] = None
    helmet_class_names: Optional[str] = Field(default=None, max_length=400)
    no_helmet_class_names: Optional[str] = Field(default=None, max_length=400)

