"""Pydantic schemas shared across FastAPI routers, services, and workers."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

MAX_EPOCH_MS = 4_102_444_800_000  # 2100-01-01T00:00:00Z
SAFE_ID_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$"

Mode = Literal["stroke", "frozen", "gym"]
Exercise = Literal["front_raise", "side_raise"]
Side = Literal["left", "right"]
Language = Literal["en", "ta"]
Reason = Literal["lean", "shrug", "forward"]
PatientCondition = Literal["stroke", "frozen", "fracture", "general"]
PatientReach = Literal["none", "waist", "chest", "shoulder", "above"]
PlanStatus = Literal["ready", "assessment", "paused"]
PlanAdjustment = Literal["initial", "progress", "hold", "reduce", "posture", "pain"]
JobStatus = Literal["queued", "processing", "completed", "failed"]


class CamelModel(BaseModel):
    """Base schema supporting both snake_case inputs and camelCase JSON output."""

    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        from_attributes=True,
        allow_inf_nan=False,
    )


class PredictRepRequest(CamelModel):
    """Repetition kinematic features used by the Random Forest classifier."""

    peak_lean: float = Field(ge=0.0, le=180.0)
    peak_shrug: float = Field(ge=0.0, le=1000.0)
    min_torso: float = Field(ge=0.0, le=10.0)
    peak_arm: float = Field(ge=0.0, le=360.0)
    duration_ms: float = Field(ge=0.0, le=3_600_000.0)
    rise_speed: float = Field(ge=-1_000_000.0, le=1_000_000.0)


class PredictRepResponse(CamelModel):
    """Predicted movement-quality class and probabilities."""

    label: str
    probs: dict[str, float]


class BatchPredictRequest(CamelModel):
    """Batch rep classification payload."""

    reps: list[PredictRepRequest] = Field(min_length=1, max_length=250)


class BatchPredictResponse(CamelModel):
    """Batch rep classification results."""

    predictions: list[PredictRepResponse]


class RepEventSchema(CamelModel):
    """Single repetition kinematic summary matching src/types.ts RepEvent."""

    index: int = Field(ge=1, le=5000)
    t: float = Field(ge=0.0, le=MAX_EPOCH_MS)
    valid: bool
    reasons: list[Reason] = Field(default_factory=list, max_length=10)
    peak_arm: float = Field(ge=0.0, le=360.0)
    peak_lean: float = Field(ge=0.0, le=180.0)
    peak_shrug: float = Field(ge=0.0, le=1000.0)
    min_torso: float = Field(ge=0.0, le=10.0)
    duration_ms: float = Field(ge=0.0, le=3_600_000.0)
    rise_speed: float = Field(ge=-1_000_000.0, le=1_000_000.0)
    ml_label: str | None = Field(default=None, max_length=32)


class SessionSummaryPayload(CamelModel):
    """Persisted exercise session summary matching src/types.ts SessionSummary."""

    id: str = Field(min_length=1, max_length=128, pattern=SAFE_ID_PATTERN)
    started_at: int = Field(ge=0, le=MAX_EPOCH_MS)
    mode: Mode
    exercise: Exercise
    lang: Language = "en"
    reps: list[RepEventSchema] = Field(default_factory=list, max_length=500)
    true_reps: int = Field(ge=0, le=5000)
    blocked_reps: int = Field(ge=0, le=5000)
    form_score: int = Field(ge=0, le=100)
    max_pain_free_angle: int = Field(ge=0, le=180)


class SessionSearchResponse(CamelModel):
    """Filtered/ranked session search response."""

    items: list[SessionSummaryPayload]
    total: int
    source: str = "postgres"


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
    baseline_recorded_at: int | None = Field(default=None, ge=0, le=MAX_EPOCH_MS)


class PatientProfileResponse(PatientProfilePayload):
    """Persisted patient profile response."""

    user_id: str


class SessionCheckinPayload(CamelModel):
    """Post-session pain and perceived difficulty check-in."""

    session_id: str = Field(min_length=1, max_length=128, pattern=SAFE_ID_PATTERN)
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


class SessionReportRequest(CamelModel):
    """Request body for generating a single session PDF report."""

    summary: SessionSummaryPayload
    mode_name: str | None = Field(default=None, max_length=80)
    exercise_name: str | None = Field(default=None, max_length=80)
    side: Side = "right"
    lean_history: list[Annotated[float, Field(ge=-180.0, le=180.0)]] = Field(
        default_factory=list, max_length=1000
    )


class ProgressReportEntry(CamelModel):
    """Paired session summary and post-session check-in."""

    session: SessionSummaryPayload
    checkin: SessionCheckinPayload


class ProgressReportRequest(CamelModel):
    """Request body for generating an account-scoped progress PDF report."""

    profile: PatientProfilePayload
    entries: list[ProgressReportEntry] = Field(default_factory=list, max_length=100)
    plan: AdaptivePlanResponse | None = None
    trend: Literal["improving", "declining", "steady", "insufficient"] = "insufficient"


class ReportJobCreateRequest(CamelModel):
    """Async PDF report job creation payload."""

    kind: Literal["session", "progress"]
    session_report: SessionReportRequest | None = None
    progress_report: ProgressReportRequest | None = None


class ReportJobResponse(CamelModel):
    """Async PDF report job status representation."""

    job_id: str
    kind: Literal["session", "progress"]
    status: JobStatus
    filename: str | None = None
    error: str | None = None
