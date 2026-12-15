"""Adaptive practice plan endpoint."""

from fastapi import APIRouter

from app.dependencies import AuthUserDep, CacheDep, DbDep
from app.schemas.patient import AdaptivePlanRequest, AdaptivePlanResponse
from app.services.patient_service import PatientService
from app.services.plan_service import make_patient_plan
from app.services.session_service import SessionService

router = APIRouter(prefix="/api/v1/plans", tags=["plans"])


@router.post("/adaptive", response_model=AdaptivePlanResponse | None)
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
