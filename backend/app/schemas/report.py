"""PDF report generation request and async job schemas."""

from typing import Literal

from pydantic import Field

from app.schemas.common import CamelModel, JobStatus, Side
from app.schemas.patient import AdaptivePlanResponse, PatientProfilePayload, SessionCheckinPayload
from app.schemas.session import SessionSummaryPayload


class SessionReportRequest(CamelModel):
    """Request body for generating a single session PDF report."""

    summary: SessionSummaryPayload
    mode_name: str | None = None
    exercise_name: str | None = None
    side: Side = "right"
    lean_history: list[float] = Field(default_factory=list)


class ProgressReportEntry(CamelModel):
    """Paired session summary and post-session check-in."""

    session: SessionSummaryPayload
    checkin: SessionCheckinPayload


class ProgressReportRequest(CamelModel):
    """Request body for generating an account-scoped progress PDF report."""

    profile: PatientProfilePayload
    entries: list[ProgressReportEntry] = Field(default_factory=list)
    plan: AdaptivePlanResponse | None = None
    trend: Literal["improving", "declining", "steady", "insufficient"] = "insufficient"


class ReportJobCreateRequest(CamelModel):
    """Async PDF report job creation payload."""

    kind: Literal["session", "progress"]
    session_report: SessionReportRequest | None = None
    progress_report: ProgressReportRequest | None = None


class ReportJobResponse(CamelModel):
    """Async PDF report job status representation."""

    job_id: str
    kind: Literal["session", "progress"]
    status: JobStatus
    filename: str | None = None
    error: str | None = None
