"""Repetition event and session summary schemas."""

from pydantic import Field

from app.schemas.common import CamelModel, Exercise, Language, Mode, Reason


class RepEventSchema(CamelModel):
    """Single repetition kinematic summary matching src/types.ts RepEvent."""

    index: int = Field(ge=1)
    t: float = Field(ge=0)
    valid: bool
    reasons: list[Reason] = Field(default_factory=list)
    peak_arm: float
    peak_lean: float
    peak_shrug: float
    min_torso: float
    duration_ms: float = Field(ge=0)
    rise_speed: float
    ml_label: str | None = None


class SessionSummaryPayload(CamelModel):
    """Persisted exercise session summary matching src/types.ts SessionSummary."""

    id: str = Field(min_length=1, max_length=128)
    started_at: int = Field(ge=0)
    mode: Mode
    exercise: Exercise
    lang: Language = "en"
    reps: list[RepEventSchema] = Field(default_factory=list)
    true_reps: int = Field(ge=0)
    blocked_reps: int = Field(ge=0)
    form_score: int = Field(ge=0, le=100)
    max_pain_free_angle: int = Field(ge=0, le=180)


class SessionSearchResponse(CamelModel):
    """Filtered/ranked session search response."""

    items: list[SessionSummaryPayload]
    total: int
    source: str = "postgres"
