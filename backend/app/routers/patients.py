"""Patient intake profile and post-session check-in routes."""

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status

from app.dependencies import AuthUserDep, CacheDep, DbDep
from app.schemas.patient import (
    PatientProfilePayload,
    PatientProfileResponse,
    SessionCheckinPayload,
    SessionCheckinResponse,
)
from app.services.patient_service import PatientService, SessionNotFoundError

router = APIRouter(prefix="/api/v1/patient", tags=["patient"])


@router.get("/profile", response_model=PatientProfileResponse | None)
async def get_profile(
    user_id: AuthUserDep,
    db: DbDep,
    cache: CacheDep,
) -> PatientProfileResponse | None:
    """Fetch the authenticated patient's saved intake profile."""
    service = PatientService(db, cache)
    return await service.get_profile(user_id)


@router.put("/profile", response_model=PatientProfileResponse)
async def upsert_profile(
    payload: PatientProfilePayload,
    user_id: AuthUserDep,
    db: DbDep,
    cache: CacheDep,
) -> PatientProfileResponse:
    """Save or update the authenticated patient's intake profile."""
    service = PatientService(db, cache)
    try:
        return await service.upsert_profile(user_id, payload)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.get("/checkins", response_model=list[SessionCheckinResponse])
async def list_checkins(
    user_id: AuthUserDep,
    db: DbDep,
    cache: CacheDep,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
) -> list[SessionCheckinResponse]:
    """List post-session pain and difficulty check-ins for the current user."""
    service = PatientService(db, cache)
    return await service.list_checkins(user_id, limit=limit)


@router.post(
    "/checkins",
    response_model=SessionCheckinResponse,
    status_code=status.HTTP_201_CREATED,
)
async def upsert_checkin(
    payload: SessionCheckinPayload,
    user_id: AuthUserDep,
    db: DbDep,
    cache: CacheDep,
) -> SessionCheckinResponse:
    """Save or update a post-session check-in linked to an existing session."""
    service = PatientService(db, cache)
    try:
        return await service.upsert_checkin(user_id, payload)
    except SessionNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
