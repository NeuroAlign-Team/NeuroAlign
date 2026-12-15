"""SQLAlchemy ORM models, async engine, and session management."""

from __future__ import annotations

import re
from datetime import UTC, datetime
from urllib.parse import quote

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    SmallInteger,
    String,
    Text,
    select,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from app.config import BACKEND_DIR, Settings


def utc_now() -> datetime:
    """Return timezone-aware UTC timestamp."""
    return datetime.now(UTC)


class Base(DeclarativeBase):
    """Declarative base for all ORM models."""


JsonType = JSON().with_variant(JSONB(), "postgresql")
UuidType = String(64).with_variant(PG_UUID(as_uuid=False), "postgresql")


class PatientProfileModel(Base):
    """ORM model for public.patient_profiles."""

    __tablename__ = "patient_profiles"

    user_id: Mapped[str] = mapped_column(UuidType, primary_key=True)
    condition_code: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    side_code: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    pain_today: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    reach_band: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    seated: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    therapist_restriction: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    clinician_cleared: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    red_flags: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    consent: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    baseline_angle: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=0)
    baseline_recorded_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class SessionSummaryModel(Base):
    """ORM model for public.session_summaries."""

    __tablename__ = "session_summaries"
    __table_args__ = (
        Index("session_summaries_user_started_idx", "user_id", "started_at"),
    )

    id: Mapped[str] = mapped_column(UuidType, primary_key=True)
    user_id: Mapped[str] = mapped_column(UuidType, nullable=False)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    mode: Mapped[str] = mapped_column(String(24), nullable=False)
    exercise: Mapped[str] = mapped_column(String(32), nullable=False)
    lang: Mapped[str] = mapped_column(String(8), nullable=False, default="en")
    reps: Mapped[list[dict]] = mapped_column(JsonType, nullable=False, default=list)
    true_reps: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    blocked_reps: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    form_score: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    max_pain_free_angle: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    search_text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    kinematic_vector: Mapped[list[float]] = mapped_column(JsonType, nullable=False, default=list)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class SessionCheckinModel(Base):
    """ORM model for public.session_checkins."""

    __tablename__ = "session_checkins"
    __table_args__ = (
        Index("session_checkins_user_created_idx", "user_id", "created_at"),
    )

    session_id: Mapped[str] = mapped_column(
        UuidType,
        ForeignKey("session_summaries.id", ondelete="CASCADE"),
        primary_key=True,
    )
    user_id: Mapped[str] = mapped_column(UuidType, nullable=False)
    side_code: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    seated: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    pain_after: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    difficulty: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class AppHealthModel(Base):
    """ORM model for public.app_health."""

    __tablename__ = "app_health"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ok: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class ReportJobModel(Base):
    """ORM model for async PDF report generation jobs."""

    __tablename__ = "report_jobs"

    job_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(UuidType, nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(24), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="queued")
    filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    payload_json: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    pdf_bytes: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


def _sanitize_userinfo_password(url: str) -> str:
    """Percent-encode unescaped special characters in the URI password segment."""
    if "://" not in url:
        return url
    scheme, rest = url.split("://", 1)
    if "@" not in rest:
        return url
    userinfo, hostpart = rest.rsplit("@", 1)
    if ":" not in userinfo:
        return url
    username, raw_password = userinfo.split(":", 1)
    safe_password = re.sub(r"%(?![0-9A-Fa-f]{2})", "%25", raw_password)
    safe_password = quote(safe_password, safe="-_.~%")
    return f"{scheme}://{username}:{safe_password}@{hostpart}"


def normalize_database_url(url: str) -> str:
    """Ensure Supabase Postgres URIs use the async psycopg v3 SQLAlchemy dialect."""
    trimmed = url.strip()
    if not trimmed:
        return f"sqlite+aiosqlite:///{(BACKEND_DIR / 'neuroalign_dev.db').as_posix()}"
    if trimmed.startswith("postgres://"):
        trimmed = "postgresql+psycopg://" + trimmed.removeprefix("postgres://")
    elif trimmed.startswith("postgresql://"):
        trimmed = "postgresql+psycopg://" + trimmed.removeprefix("postgresql://")
    normalized = _sanitize_userinfo_password(trimmed)
    host_segment = normalized.split("@", 1)[-1].split("/", 1)[0].lower()
    if (
        normalized.startswith("postgresql+psycopg://")
        and any(domain in host_segment for domain in (".supabase.", ".render.com"))
        and "sslmode=" not in normalized
    ):
        sep = "&" if "?" in normalized else "?"
        normalized = f"{normalized}{sep}sslmode=require"
    return normalized


def create_engine_and_sessionmaker(
    settings: Settings,
) -> tuple[AsyncEngine, async_sessionmaker[AsyncSession]]:
    """Build an async SQLAlchemy engine configured for Postgres or SQLite."""
    db_url = normalize_database_url(settings.database_url)
    is_sqlite = db_url.startswith("sqlite")
    kwargs: dict = {"echo": settings.debug, "pool_pre_ping": not is_sqlite}
    if not is_sqlite:
        kwargs["pool_size"] = settings.db_pool_size
        kwargs["max_overflow"] = settings.db_max_overflow
        kwargs["pool_recycle"] = 300
        kwargs["pool_timeout"] = 10
        connect_args: dict = {"connect_timeout": 5}
        if "pooler.supabase.com" in db_url:
            connect_args["prepare_threshold"] = None
        kwargs["connect_args"] = connect_args
    engine = create_async_engine(db_url, **kwargs)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    return engine, session_factory


async def init_db(
    engine: AsyncEngine,
    session_factory: async_sessionmaker[AsyncSession],
    *,
    create_tables: bool = True,
) -> None:
    """Ensure tables (dev/test) and singleton app_health row exist idempotently."""
    schema_ready = False
    try:
        async with session_factory() as probe_session:
            existing = await probe_session.execute(
                select(AppHealthModel).where(AppHealthModel.id == 1)
            )
            if existing.scalar_one_or_none() is not None:
                return
            schema_ready = True
    except SQLAlchemyError:
        schema_ready = False

    if not schema_ready and create_tables:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

    async with session_factory() as session:
        existing = await session.execute(select(AppHealthModel).where(AppHealthModel.id == 1))
        if existing.scalar_one_or_none() is None:
            session.add(AppHealthModel(id=1, ok=True))
            try:
                await session.commit()
            except IntegrityError:
                await session.rollback()
