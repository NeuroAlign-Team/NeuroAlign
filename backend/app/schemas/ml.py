"""Machine learning rep classification schemas."""

from pydantic import Field

from app.schemas.common import CamelModel


class PredictRepRequest(CamelModel):
    """Repetition kinematic features used by the Random Forest classifier."""

    peak_lean: float
    peak_shrug: float
    min_torso: float
    peak_arm: float
    duration_ms: float = Field(ge=0)
    rise_speed: float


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
