"""Core REST endpoints: health, ML scoring, adaptive plans, patients, and sessions."""

import logging
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Response, status
from sqlalchemy import text

from app.dependencies import AuthUserDep, CacheDep, DbDep, MLDep
from app.schemas import (
    SAFE_ID_PATTERN,
    AdaptivePlanRequest,
    AdaptivePlanResponse,
    BatchPredictRequest,
    BatchPredictResponse,
    CamelModel,
    Exercise,
    Mode,
    PatientProfilePayload,
    PatientProfileResponse,
    PredictRepRequest,
    PredictRepResponse,
    Reason,
    SessionCheckinPayload,
    SessionCheckinResponse,
    SessionSearchResponse,
    SessionSummaryPayload,
)
from app.services.patient_service import PatientService, SessionNotFoundError
from app.services.plan_service import make_patient_plan
from app.services.session_service import SessionService

logger = logging.getLogger(__name__)
router = APIRouter()


class HealthResponse(CamelModel):
    """Service readiness status across Postgres, Redis, and ML model."""

    status: str
    database: str
    cache_backend: str
    cache_connected: bool
    ml_ready: bool


@router.get("/health", response_model=HealthResponse, tags=["health"])
@router.get("/api/v1/health", response_model=HealthResponse, tags=["health"])
async def health_check(
    response: Response,
    db: DbDep,
    cache: CacheDep,
    ml: MLDep,
) -> HealthResponse:
    """Return runtime status of DB, Redis/fallback cache, and Random Forest model."""
    db_status = "ok"
    try:
        await db.execute(text("SELECT 1"))
    except Exception:
        logger.exception("Health check database probe failed")
        db_status = "error"
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE

    redis_ok = await cache.ping()
    return HealthResponse(
        status="ok" if db_status == "ok" else "degraded",
        database=db_status,
        cache_backend=cache.backend_name,
        cache_connected=redis_ok,
        ml_ready=ml.is_ready,
    )


@router.post("/api/v1/ml/predict", response_model=PredictRepResponse, tags=["ml"])
async def predict_rep(
    payload: PredictRepRequest,
    _user_id: AuthUserDep,
    ml: MLDep,
) -> PredictRepResponse:
    """Classify a single completed repetition with the Random Forest classifier."""
    return ml.predict_rep(payload)


@router.post("/api/v1/ml/predict/batch", response_model=BatchPredictResponse, tags=["ml"])
async def predict_batch(
    payload: BatchPredictRequest,
    _user_id: AuthUserDep,
    ml: MLDep,
) -> BatchPredictResponse:
    """Classify a batch of repetitions in one call."""
    return BatchPredictResponse(
        predictions=[ml.predict_rep(item) for item in payload.reps]
    )


@router.post("/api/v1/plans/adaptive", response_model=AdaptivePlanResponse | None, tags=["plans"])
async def compute_adaptive_plan(
    payload: AdaptivePlanRequest,
    user_id: AuthUserDep,
    db: DbDep,
    cache: CacheDep,
) -> AdaptivePlanResponse | None:
    """Compute a personalized training plan from profile, reach, history, and check-ins."""
    patient_service = PatientService(db, cache)
    session_service = SessionService(db, cache)

    profile = payload.profile or await patient_service.get_profile(user_id)
    if profile is None:
        return None

    history = await session_service.list_sessions(user_id, limit=100)
    checkins = await patient_service.list_checkins(user_id, limit=100)
    return make_patient_plan(
        profile=profile,
        measured_reach=payload.measured_reach,
        mode=payload.mode,
        exercise=payload.exercise,
        history=history,
        checkins=checkins,
    )


@router.get(
    "/api/v1/patient/profile",
    response_model=PatientProfileResponse | None,
    tags=["patient"],
)
async def get_profile(
    user_id: AuthUserDep,
    db: DbDep,
    cache: CacheDep,
) -> PatientProfileResponse | None:
    """Fetch the authenticated patient's saved intake profile."""
    return await PatientService(db, cache).get_profile(user_id)


@router.put("/api/v1/patient/profile", response_model=PatientProfileResponse, tags=["patient"])
async def upsert_profile(
    payload: PatientProfilePayload,
    user_id: AuthUserDep,
    db: DbDep,
    cache: CacheDep,
) -> PatientProfileResponse:
    """Save or update the authenticated patient's intake profile."""
    try:
        return await PatientService(db, cache).upsert_profile(user_id, payload)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.get(
    "/api/v1/patient/checkins",
    response_model=list[SessionCheckinResponse],
    tags=["patient"],
)
async def list_checkins(
    user_id: AuthUserDep,
    db: DbDep,
    cache: CacheDep,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
) -> list[SessionCheckinResponse]:
    """List post-session pain and difficulty check-ins for the current user."""
    return await PatientService(db, cache).list_checkins(user_id, limit=limit)


@router.post(
    "/api/v1/patient/checkins",
    response_model=SessionCheckinResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["patient"],
)
async def upsert_checkin(
    payload: SessionCheckinPayload,
    user_id: AuthUserDep,
    db: DbDep,
    cache: CacheDep,
) -> SessionCheckinResponse:
    """Save or update a post-session check-in linked to an existing session."""
    try:
        return await PatientService(db, cache).upsert_checkin(user_id, payload)
    except SessionNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.get("/api/v1/sessions", response_model=list[SessionSummaryPayload], tags=["sessions"])
async def list_sessions(
    user_id: AuthUserDep,
    db: DbDep,
    cache: CacheDep,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
) -> list[SessionSummaryPayload]:
    """List exercise sessions owned by the current authenticated user."""
    return await SessionService(db, cache).list_sessions(user_id, limit=limit)


@router.post(
    "/api/v1/sessions",
    response_model=SessionSummaryPayload,
    status_code=status.HTTP_201_CREATED,
    tags=["sessions"],
)
async def upsert_session(
    payload: SessionSummaryPayload,
    user_id: AuthUserDep,
    db: DbDep,
    cache: CacheDep,
) -> SessionSummaryPayload:
    """Save or update a session summary."""
    try:
        return await SessionService(db, cache).upsert_session(user_id, payload)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc


@router.get("/api/v1/sessions/search", response_model=SessionSearchResponse, tags=["sessions"])
async def search_sessions(
    user_id: AuthUserDep,
    db: DbDep,
    cache: CacheDep,
    q: Annotated[str | None, Query(max_length=200)] = None,
    mode: Mode | None = None,
    exercise: Exercise | None = None,
    reason: Reason | None = None,
    min_form_score: Annotated[int | None, Query(ge=0, le=100)] = None,
    similar_to: Annotated[str | None, Query(max_length=128, pattern=SAFE_ID_PATTERN)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> SessionSearchResponse:
    """Search and rank sessions by full-text tokens, form flags, or kinematic similarity."""
    return await SessionService(db, cache).search_sessions(
        user_id,
        q=q,
        mode=mode,
        exercise=exercise,
        reason=reason,
        min_form_score=min_form_score,
        similar_to=similar_to,
        limit=limit,
    )


@router.get(
    "/api/v1/sessions/{session_id}",
    response_model=SessionSummaryPayload,
    tags=["sessions"],
)
async def get_session(
    session_id: str,
    user_id: AuthUserDep,
    db: DbDep,
    cache: CacheDep,
) -> SessionSummaryPayload:
    """Fetch a single session summary owned by the current user."""
    session = await SessionService(db, cache).get_session(user_id, session_id)
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    return session
