"""Exercise session summary CRUD and semantic/full-text search routes."""

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status

from app.dependencies import AuthUserDep, CacheDep, DbDep
from app.schemas.common import Exercise, Mode, Reason
from app.schemas.session import SessionSearchResponse, SessionSummaryPayload
from app.services.session_service import SessionService

router = APIRouter(prefix="/api/v1/sessions", tags=["sessions"])


@router.get("", response_model=list[SessionSummaryPayload])
async def list_sessions(
    user_id: AuthUserDep,
    db: DbDep,
    cache: CacheDep,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
) -> list[SessionSummaryPayload]:
    """List exercise sessions owned by the current authenticated user."""
    service = SessionService(db, cache)
    return await service.list_sessions(user_id, limit=limit)


@router.post("", response_model=SessionSummaryPayload, status_code=status.HTTP_201_CREATED)
async def upsert_session(
    payload: SessionSummaryPayload,
    user_id: AuthUserDep,
    db: DbDep,
    cache: CacheDep,
) -> SessionSummaryPayload:
    """Save or update a session summary."""
    service = SessionService(db, cache)
    try:
        return await service.upsert_session(user_id, payload)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc


@router.get("/search", response_model=SessionSearchResponse)
async def search_sessions(
    user_id: AuthUserDep,
    db: DbDep,
    cache: CacheDep,
    q: str | None = None,
    mode: Mode | None = None,
    exercise: Exercise | None = None,
    reason: Reason | None = None,
    min_form_score: Annotated[int | None, Query(ge=0, le=100)] = None,
    similar_to: str | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> SessionSearchResponse:
    """Search and rank sessions by full-text tokens, form flags, or kinematic similarity."""
    service = SessionService(db, cache)
    return await service.search_sessions(
        user_id,
        q=q,
        mode=mode,
        exercise=exercise,
        reason=reason,
        min_form_score=min_form_score,
        similar_to=similar_to,
        limit=limit,
    )


@router.get("/{session_id}", response_model=SessionSummaryPayload)
async def get_session(
    session_id: str,
    user_id: AuthUserDep,
    db: DbDep,
    cache: CacheDep,
) -> SessionSummaryPayload:
    """Fetch a single session summary owned by the current user."""
    service = SessionService(db, cache)
    session = await service.get_session(user_id, session_id)
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    return session
