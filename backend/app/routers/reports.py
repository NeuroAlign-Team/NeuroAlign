"""Synchronous and async-queued PDF report generation routes."""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, BackgroundTasks, HTTPException, Request, Response, status

from app.db.models import ReportJobModel
from app.dependencies import AuthUserDep, BrokerDep, CacheDep, DbDep, get_app_settings
from app.schemas.report import (
    ProgressReportRequest,
    ReportJobCreateRequest,
    ReportJobResponse,
    SessionReportRequest,
)
from app.services.pdf_service import build_progress_pdf, build_session_pdf
from app.worker import process_report_job

router = APIRouter(prefix="/api/v1/reports", tags=["reports"])


@router.post("/session")
async def generate_session_pdf(
    payload: SessionReportRequest,
    request: Request,
    _user_id: AuthUserDep,
) -> Response:
    """Generate and return a session summary PDF immediately."""
    settings = get_app_settings(request)
    pdf_bytes = await asyncio.to_thread(build_session_pdf, payload, settings.brand_mark_path)
    date_tag = datetime.fromtimestamp(payload.summary.started_at / 1000.0, tz=UTC).strftime(
        "%Y-%m-%d"
    )
    filename = f"neuroalign-session-{date_tag}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/progress")
async def generate_progress_pdf(
    payload: ProgressReportRequest,
    request: Request,
    _user_id: AuthUserDep,
) -> Response:
    """Generate and return an account progress PDF immediately."""
    settings = get_app_settings(request)
    pdf_bytes = await asyncio.to_thread(build_progress_pdf, payload, settings.brand_mark_path)
    date_tag = datetime.now(UTC).strftime("%Y-%m-%d")
    filename = f"neuroalign-progress-{date_tag}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/jobs", response_model=ReportJobResponse, status_code=status.HTTP_202_ACCEPTED)
async def enqueue_report_job(
    payload: ReportJobCreateRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    user_id: AuthUserDep,
    db: DbDep,
    cache: CacheDep,
    broker: BrokerDep,
) -> ReportJobResponse:
    """Queue an async PDF report generation job backed by Redis Streams + worker."""
    if payload.kind == "session":
        if payload.session_report is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="sessionReport payload is required for kind='session'",
            )
        raw_payload = payload.session_report.model_dump(by_alias=True)
    else:
        if payload.progress_report is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="progressReport payload is required for kind='progress'",
            )
        raw_payload = payload.progress_report.model_dump(by_alias=True)

    job_id = str(uuid.uuid4())
    row = ReportJobModel(
        job_id=job_id,
        user_id=user_id,
        kind=payload.kind,
        status="queued",
        payload_json=raw_payload,
    )
    db.add(row)
    await db.commit()

    await cache.enqueue_report_job(job_id)
    settings = get_app_settings(request)
    background_tasks.add_task(
        process_report_job,
        job_id,
        request.app.state.session_factory,
        settings,
        broker,
    )
    return ReportJobResponse(job_id=job_id, kind=payload.kind, status="queued")


@router.get("/jobs/{job_id}", response_model=ReportJobResponse)
async def get_report_job(
    job_id: str,
    user_id: AuthUserDep,
    db: DbDep,
) -> ReportJobResponse:
    """Inspect status of an async PDF report job."""
    job = await db.get(ReportJobModel, job_id)
    if job is None or job.user_id != user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report job not found")
    return ReportJobResponse(
        job_id=job.job_id,
        kind=job.kind,  # type: ignore[arg-type]
        status=job.status,  # type: ignore[arg-type]
        filename=job.filename,
        error=job.error,
    )


@router.get("/jobs/{job_id}/download")
async def download_report_job(
    job_id: str,
    user_id: AuthUserDep,
    db: DbDep,
) -> Response:
    """Download the generated PDF bytes once a report job completes."""
    job = await db.get(ReportJobModel, job_id)
    if job is None or job.user_id != user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report job not found")
    if job.status != "completed" or not job.pdf_bytes:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Report job is not ready (status={job.status})",
        )
    filename = job.filename or f"neuroalign-{job.kind}.pdf"
    return Response(
        content=job.pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
