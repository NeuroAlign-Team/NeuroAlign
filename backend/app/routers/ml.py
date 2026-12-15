"""ML rep classification endpoints."""

from fastapi import APIRouter

from app.dependencies import AuthUserDep, MLDep
from app.schemas.ml import (
    BatchPredictRequest,
    BatchPredictResponse,
    PredictRepRequest,
    PredictRepResponse,
)

router = APIRouter(prefix="/api/v1/ml", tags=["ml"])


@router.post("/predict", response_model=PredictRepResponse)
async def predict_rep(
    payload: PredictRepRequest,
    _user_id: AuthUserDep,
    ml: MLDep,
) -> PredictRepResponse:
    """Classify a single completed repetition with the Random Forest classifier."""
    return ml.predict_rep(payload)


@router.post("/predict/batch", response_model=BatchPredictResponse)
async def predict_batch(
    payload: BatchPredictRequest,
    _user_id: AuthUserDep,
    ml: MLDep,
) -> BatchPredictResponse:
    """Classify a batch of repetitions in one call."""
    return BatchPredictResponse(
        predictions=[ml.predict_rep(item) for item in payload.reps]
    )
