"""Patient profile and check-in persistence service with Redis cache-aside."""

from __future__ import annotations

from datetime import UTC, datetime

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import PatientProfileModel, SessionCheckinModel, SessionSummaryModel
from app.schemas import (
    PatientCondition,
    PatientProfilePayload,
    PatientProfileResponse,
    PatientReach,
    SessionCheckinPayload,
    SessionCheckinResponse,
)
from app.services.cache_service import CacheService

CONDITIONS: tuple[PatientCondition, ...] = ("stroke", "frozen", "fracture", "general")
REACHES: tuple[PatientReach, ...] = ("none", "waist", "chest", "shoulder", "above")


def _profile_cache_key(user_id: str) -> str:
    return f"neuroalign:patient:{user_id}:profile"


def _checkins_cache_key(user_id: str) -> str:
    return f"neuroalign:patient:{user_id}:checkins"


def _to_profile_response(row: PatientProfileModel) -> PatientProfileResponse:
    condition = CONDITIONS[row.condition_code - 1]
    reach = REACHES[row.reach_band]
    recorded_ms = (
        int(row.baseline_recorded_at.timestamp() * 1000) if row.baseline_recorded_at else None
    )
    return PatientProfileResponse(
        user_id=row.user_id,
        condition=condition,
        side="left" if row.side_code == 0 else "right",
        pain_today=row.pain_today,
        reach=reach,
        seated=row.seated,
        therapist_restriction=row.therapist_restriction,
        clinician_cleared=row.clinician_cleared,
        red_flags=row.red_flags,
        consent=row.consent,
        baseline_angle=row.baseline_angle,
        baseline_recorded_at=recorded_ms,
    )


def _to_checkin_response(row: SessionCheckinModel) -> SessionCheckinResponse:
    return SessionCheckinResponse(
        session_id=row.session_id,
        side="left" if row.side_code == 0 else "right",
        seated=row.seated,
        pain_after=row.pain_after,
        difficulty=row.difficulty,
        created_at=int(row.created_at.timestamp() * 1000),
    )


class SessionNotFoundError(Exception):
    """Raised when a check-in references a missing or unauthorized session."""


class PatientService:
    """Service for loading and persisting patient intake profiles and check-ins."""

    def __init__(self, db: AsyncSession, cache: CacheService) -> None:
        self._db = db
        self._cache = cache

    async def get_profile(self, user_id: str) -> PatientProfileResponse | None:
        """Load patient profile using Redis cache-aside."""
        cache_key = _profile_cache_key(user_id)
        cached = await self._cache.get_json(cache_key)
        if isinstance(cached, dict):
            try:
                return PatientProfileResponse.model_validate(cached)
            except ValidationError:
                await self._cache.delete_keys(cache_key)

        row = await self._db.get(PatientProfileModel, user_id)
        if row is None:
            return None
        profile = _to_profile_response(row)
        await self._cache.set_json(cache_key, profile.model_dump(by_alias=True))
        return profile

    async def upsert_profile(
        self,
        user_id: str,
        payload: PatientProfilePayload,
    ) -> PatientProfileResponse:
        """Create or update a patient profile and invalidate cached profile."""
        if not payload.consent:
            raise ValueError("Explicit consent is required before saving patient data.")

        recorded_at = (
            datetime.fromtimestamp(payload.baseline_recorded_at / 1000.0, tz=UTC)
            if payload.baseline_recorded_at is not None
            else None
        )
        now = datetime.now(UTC)
        existing = await self._db.get(PatientProfileModel, user_id)

        condition_code = CONDITIONS.index(payload.condition) + 1
        side_code = 0 if payload.side == "left" else 1
        reach_band = REACHES.index(payload.reach)

        if existing is None:
            row = PatientProfileModel(
                user_id=user_id,
                condition_code=condition_code,
                side_code=side_code,
                pain_today=payload.pain_today,
                reach_band=reach_band,
                seated=payload.seated,
                therapist_restriction=payload.therapist_restriction,
                clinician_cleared=payload.clinician_cleared,
                red_flags=payload.red_flags,
                consent=payload.consent,
                baseline_angle=payload.baseline_angle,
                baseline_recorded_at=recorded_at,
                updated_at=now,
            )
            self._db.add(row)
        else:
            existing.condition_code = condition_code
            existing.side_code = side_code
            existing.pain_today = payload.pain_today
            existing.reach_band = reach_band
            existing.seated = payload.seated
            existing.therapist_restriction = payload.therapist_restriction
            existing.clinician_cleared = payload.clinician_cleared
            existing.red_flags = payload.red_flags
            existing.consent = payload.consent
            existing.baseline_angle = payload.baseline_angle
            existing.baseline_recorded_at = recorded_at
            existing.updated_at = now
            row = existing

        await self._db.commit()
        await self._db.refresh(row)
        response = _to_profile_response(row)
        await self._cache.set_json(_profile_cache_key(user_id), response.model_dump(by_alias=True))
        return response

    async def list_checkins(
        self,
        user_id: str,
        limit: int = 100,
    ) -> list[SessionCheckinResponse]:
        """List post-session check-ins ordered newest-first."""
        cache_key = _checkins_cache_key(user_id)
        if limit == 100:
            cached = await self._cache.get_json(cache_key)
            if isinstance(cached, list):
                try:
                    return [SessionCheckinResponse.model_validate(item) for item in cached]
                except ValidationError:
                    await self._cache.delete_keys(cache_key)

        stmt = (
            select(SessionCheckinModel)
            .where(SessionCheckinModel.user_id == user_id)
            .order_by(SessionCheckinModel.created_at.desc())
            .limit(limit)
        )
        rows = (await self._db.execute(stmt)).scalars().all()
        items = [_to_checkin_response(row) for row in rows]
        if limit == 100:
            await self._cache.set_json(
                cache_key,
                [item.model_dump(by_alias=True) for item in items],
            )
        return items

    async def upsert_checkin(
        self,
        user_id: str,
        payload: SessionCheckinPayload,
    ) -> SessionCheckinResponse:
        """Create or update a post-session check-in owned by the authenticated user."""
        try:
            session_row = await self._db.get(SessionSummaryModel, payload.session_id)
        except SQLAlchemyError as exc:
            raise SessionNotFoundError("Session not found for current user.") from exc
        if session_row is None or session_row.user_id != user_id:
            raise SessionNotFoundError("Session not found for current user.")

        side_code = 0 if payload.side == "left" else 1
        existing = await self._db.get(SessionCheckinModel, payload.session_id)
        if existing is None:
            row = SessionCheckinModel(
                session_id=payload.session_id,
                user_id=user_id,
                side_code=side_code,
                seated=payload.seated,
                pain_after=payload.pain_after,
                difficulty=payload.difficulty,
            )
            self._db.add(row)
        else:
            existing.side_code = side_code
            existing.seated = payload.seated
            existing.pain_after = payload.pain_after
            existing.difficulty = payload.difficulty
            row = existing

        await self._db.commit()
        await self._db.refresh(row)
        await self._cache.delete_keys(_checkins_cache_key(user_id))
        return _to_checkin_response(row)
