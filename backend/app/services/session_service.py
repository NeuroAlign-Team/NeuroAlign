"""Session summary CRUD, caching, full-text search, and kinematic vector similarity."""

from __future__ import annotations

import math
from datetime import UTC, datetime

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import SessionSummaryModel
from app.schemas import RepEventSchema, SessionSearchResponse, SessionSummaryPayload
from app.services.cache_service import CacheService
from app.services.ml_service import MLService


def _sessions_cache_key(user_id: str) -> str:
    return f"neuroalign:sessions:{user_id}:recent"


_MODE_ALIASES: dict[str, str] = {
    "stroke": "stroke",
    "frozen": "frozen shoulder",
    "gym": "gym posture",
}

_EXERCISE_ALIASES: dict[str, str] = {
    "front_raise": "front_raise front arm raise",
    "side_raise": "side_raise side lateral raise",
}


def _collect_search_tokens(
    *,
    mode: str,
    exercise: str,
    lang: str,
    reps: list[dict],
    extra: str = "",
) -> str:
    tokens: list[str] = [
        _MODE_ALIASES.get(mode, mode),
        _EXERCISE_ALIASES.get(exercise, exercise),
        lang,
    ]
    if extra:
        tokens.append(extra)
    for rep in reps:
        for reason in rep.get("reasons") or []:
            if isinstance(reason, str):
                tokens.append(reason)
        ml_label = rep.get("mlLabel") or rep.get("ml_label")
        if isinstance(ml_label, str):
            tokens.append(ml_label)
    deduped = dict.fromkeys(
        part
        for raw in tokens
        for part in raw.lower().split()
        if part.strip()
    )
    return " ".join(deduped.keys())


def _build_search_text(payload: SessionSummaryPayload) -> str:
    reps_data = [
        {
            "reasons": rep.reasons,
            "mlLabel": rep.ml_label,
        }
        for rep in payload.reps
    ]
    return _collect_search_tokens(
        mode=payload.mode,
        exercise=payload.exercise,
        lang=payload.lang,
        reps=reps_data,
    )


def _row_search_haystack(row: SessionSummaryModel) -> str:
    date_tokens = row.started_at.strftime("%Y-%m-%d %d/%m/%Y")
    return _collect_search_tokens(
        mode=row.mode,
        exercise=row.exercise,
        lang=row.lang,
        reps=row.reps or [],
        extra=f"{row.search_text or ''} {date_tokens}",
    )


def _cosine_similarity(vec_a: list[float], vec_b: list[float]) -> float:
    if not vec_a or not vec_b or len(vec_a) != len(vec_b):
        return 0.0
    dot = sum(a * b for a, b in zip(vec_a, vec_b, strict=True))
    norm_a = math.sqrt(sum(a * a for a in vec_a))
    norm_b = math.sqrt(sum(b * b for b in vec_b))
    if norm_a <= 1e-9 or norm_b <= 1e-9:
        return 0.0
    return dot / (norm_a * norm_b)


def _to_session_payload(row: SessionSummaryModel) -> SessionSummaryPayload:
    reps: list[RepEventSchema] = []
    for item in row.reps or []:
        try:
            reps.append(RepEventSchema.model_validate(item))
        except ValidationError:
            # Guard against legacy stored outliers breaking list_sessions responses.
            if isinstance(item, dict):
                coerced = dict(item)
                if isinstance(coerced.get("riseSpeed"), (int, float)):
                    coerced["riseSpeed"] = max(-1_000_000.0, min(1_000_000.0, coerced["riseSpeed"]))
                try:
                    reps.append(RepEventSchema.model_validate(coerced))
                except ValidationError:
                    continue
    return SessionSummaryPayload(
        id=row.id,
        started_at=int(row.started_at.timestamp() * 1000),
        mode=row.mode,  # type: ignore[arg-type]
        exercise=row.exercise,  # type: ignore[arg-type]
        lang=row.lang,  # type: ignore[arg-type]
        reps=reps,
        true_reps=row.true_reps,
        blocked_reps=row.blocked_reps,
        form_score=row.form_score,
        max_pain_free_angle=row.max_pain_free_angle,
    )


class SessionService:
    """Service for persisting, caching, and searching exercise sessions."""

    def __init__(self, db: AsyncSession, cache: CacheService) -> None:
        self._db = db
        self._cache = cache

    async def upsert_session(
        self,
        user_id: str,
        payload: SessionSummaryPayload,
    ) -> SessionSummaryPayload:
        """Save or update a session summary owned by the authenticated user."""
        started_dt = datetime.fromtimestamp(payload.started_at / 1000.0, tz=UTC)
        reps_json = [rep.model_dump(by_alias=True, exclude_none=True) for rep in payload.reps]
        search_text = _build_search_text(payload)
        kinematic_vector = MLService.compute_kinematic_vector(payload)

        existing = await self._db.get(SessionSummaryModel, payload.id)
        if existing is not None and existing.user_id != user_id:
            raise PermissionError("Cannot overwrite another user's session.")

        if existing is None:
            row = SessionSummaryModel(
                id=payload.id,
                user_id=user_id,
                started_at=started_dt,
                mode=payload.mode,
                exercise=payload.exercise,
                lang=payload.lang,
                reps=reps_json,
                true_reps=payload.true_reps,
                blocked_reps=payload.blocked_reps,
                form_score=payload.form_score,
                max_pain_free_angle=payload.max_pain_free_angle,
                search_text=search_text,
                kinematic_vector=kinematic_vector,
            )
            self._db.add(row)
        else:
            existing.started_at = started_dt
            existing.mode = payload.mode
            existing.exercise = payload.exercise
            existing.lang = payload.lang
            existing.reps = reps_json
            existing.true_reps = payload.true_reps
            existing.blocked_reps = payload.blocked_reps
            existing.form_score = payload.form_score
            existing.max_pain_free_angle = payload.max_pain_free_angle
            existing.search_text = search_text
            existing.kinematic_vector = kinematic_vector
            row = existing

        await self._db.commit()
        await self._db.refresh(row)
        await self._cache.delete_keys(_sessions_cache_key(user_id))
        return _to_session_payload(row)

    async def list_sessions(
        self,
        user_id: str,
        limit: int = 100,
    ) -> list[SessionSummaryPayload]:
        """Return recent sessions for a user using Redis cache-aside."""
        cache_key = _sessions_cache_key(user_id)
        if limit == 100:
            cached = await self._cache.get_json(cache_key)
            if isinstance(cached, list):
                try:
                    return [SessionSummaryPayload.model_validate(item) for item in cached]
                except ValidationError:
                    await self._cache.delete_keys(cache_key)

        stmt = (
            select(SessionSummaryModel)
            .where(SessionSummaryModel.user_id == user_id)
            .order_by(SessionSummaryModel.started_at.desc())
            .limit(limit)
        )
        rows = (await self._db.execute(stmt)).scalars().all()
        items = [_to_session_payload(row) for row in rows]
        if limit == 100:
            await self._cache.set_json(
                cache_key,
                [item.model_dump(by_alias=True) for item in items],
            )
        return items

    async def get_session(self, user_id: str, session_id: str) -> SessionSummaryPayload | None:
        """Fetch a single session if owned by the current user."""
        try:
            row = await self._db.get(SessionSummaryModel, session_id)
        except SQLAlchemyError:
            return None
        if row is None or row.user_id != user_id:
            return None
        return _to_session_payload(row)

    async def search_sessions(
        self,
        user_id: str,
        *,
        q: str | None = None,
        mode: str | None = None,
        exercise: str | None = None,
        reason: str | None = None,
        min_form_score: int | None = None,
        similar_to: str | None = None,
        limit: int = 50,
    ) -> SessionSearchResponse:
        """Filter sessions by text, reason, form threshold, and kinematic similarity."""
        scan_limit = max(250, limit * 5)
        stmt = (
            select(SessionSummaryModel)
            .where(SessionSummaryModel.user_id == user_id)
            .order_by(SessionSummaryModel.started_at.desc())
            .limit(scan_limit)
        )
        if mode:
            stmt = stmt.where(SessionSummaryModel.mode == mode)
        if exercise:
            stmt = stmt.where(SessionSummaryModel.exercise == exercise)
        if min_form_score is not None:
            stmt = stmt.where(SessionSummaryModel.form_score >= min_form_score)

        rows = (await self._db.execute(stmt)).scalars().all()

        anchor_vector: list[float] | None = None
        if similar_to:
            try:
                anchor = await self._db.get(SessionSummaryModel, similar_to)
            except SQLAlchemyError:
                anchor = None
            if anchor is not None and anchor.user_id == user_id and anchor.kinematic_vector:
                anchor_vector = anchor.kinematic_vector

        query_terms = [part.strip().lower() for part in (q or "").split() if part.strip()]
        filtered: list[tuple[float, SessionSummaryModel]] = []
        for row in rows:
            haystack = _row_search_haystack(row) if query_terms else ""
            if query_terms and not all(term in haystack for term in query_terms):
                continue
            if reason:
                has_reason = any(reason in (rep.get("reasons") or []) for rep in (row.reps or []))
                if not has_reason:
                    continue
            if similar_to and row.id == similar_to:
                continue
            score = (
                _cosine_similarity(anchor_vector, row.kinematic_vector or [])
                if anchor_vector is not None
                else 0.0
            )
            filtered.append((score, row))

        if anchor_vector is not None:
            filtered.sort(key=lambda pair: pair[0], reverse=True)

        sliced = filtered[:limit]
        return SessionSearchResponse(
            items=[_to_session_payload(row) for _, row in sliced],
            total=len(filtered),
            source="pgvector-fts" if anchor_vector is not None or query_terms else "postgres",
        )
