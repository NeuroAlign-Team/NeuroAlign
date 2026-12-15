"""SQLAlchemy ORM models matching Supabase migrations and extending search/jobs."""

from datetime import UTC, datetime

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
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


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
