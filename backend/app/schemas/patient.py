"""Patient profile, check-in, and adaptive plan schemas."""

from pydantic import Field

from app.schemas.common import (
    CamelModel,
    Exercise,
    Mode,
    PatientCondition,
    PatientReach,
    PlanAdjustment,
    PlanStatus,
    Side,
)


class PatientProfilePayload(CamelModel):
    """Patient intake and baseline range payload."""

    condition: PatientCondition
    side: Side
    pain_today: int = Field(ge=0, le=10)
    reach: PatientReach
    seated: bool = True
    therapist_restriction: bool = False
    clinician_cleared: bool = False
    red_flags: bool = False
    consent: bool = True
    baseline_angle: int = Field(default=0, ge=0, le=180)
    baseline_recorded_at: int | None = None


class PatientProfileResponse(PatientProfilePayload):
    """Persisted patient profile response."""

    user_id: str


class SessionCheckinPayload(CamelModel):
    """Post-session pain and perceived difficulty check-in."""

    session_id: str = Field(min_length=1, max_length=128)
    side: Side
    seated: bool = True
    pain_after: int = Field(ge=0, le=10)
    difficulty: int = Field(ge=0, le=4)


class SessionCheckinResponse(SessionCheckinPayload):
    """Persisted post-session check-in record."""

    created_at: int


class AdaptivePlanRequest(CamelModel):
    """Input payload for computing an adaptive training plan."""

    profile: PatientProfilePayload | None = None
    measured_reach: int = Field(default=0, ge=0, le=180)
    mode: Mode = "stroke"
    exercise: Exercise = "front_raise"


class AdaptivePlanResponse(CamelModel):
    """Computed adaptive training plan matching src/ui/patientPlan.ts."""

    status: PlanStatus
    level: int = Field(ge=1, le=4)
    exercises: list[Exercise]
    max_reach: int = Field(ge=0, le=180)
    target_angle: int = Field(ge=0, le=180)
    reps: int = Field(ge=0)
    sets: int = Field(ge=0)
    rest_seconds: int = Field(ge=0)
    adjustment: PlanAdjustment
