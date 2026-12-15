"""PDF report endpoints, async worker jobs, WebSocket telemetry, and SSE streams."""

from __future__ import annotations

import asyncio
import json
import uuid
from collections.abc import AsyncGenerator
from datetime import UTC, datetime

from fastapi import (
    APIRouter,
    BackgroundTasks,
    HTTPException,
    Query,
    Request,
    Response,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from fastapi.responses import StreamingResponse
from jwt.exceptions import PyJWTError

from app.database import ReportJobModel
from app.dependencies import (
    AuthUserDep,
    BrokerDep,
    CacheDep,
    DbDep,
    decode_supabase_token,
    get_app_settings,
)
from app.schemas import (
    ProgressReportRequest,
    ReportJobCreateRequest,
    ReportJobResponse,
    SessionReportRequest,
)
from app.services.pdf_service import build_progress_pdf, build_session_pdf
from app.worker import process_report_job

router = APIRouter()


@router.post("/api/v1/reports/session", tags=["reports"])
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


@router.post("/api/v1/reports/progress", tags=["reports"])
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


@router.post(
    "/api/v1/reports/jobs",
    response_model=ReportJobResponse,
    status_code=status.HTTP_202_ACCEPTED,
    tags=["reports"],
)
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


@router.get("/api/v1/reports/jobs/{job_id}", response_model=ReportJobResponse, tags=["reports"])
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


@router.get("/api/v1/reports/jobs/{job_id}/download", tags=["reports"])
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


def _authenticate_ws(websocket: WebSocket, token: str | None) -> str | None:
    settings = websocket.app.state.settings
    if token:
        try:
            payload = decode_supabase_token(token, settings)
            sub = payload.get("sub")
            return str(sub) if sub else None
        except (PyJWTError, HTTPException):
            return None

    dev_user = websocket.headers.get("x-dev-user-id", "").strip()
    if settings.allow_dev_header_auth and dev_user:
        return dev_user
    return None


@router.websocket("/api/v1/ws/telemetry/{session_id}")
async def session_telemetry_ws(
    websocket: WebSocket,
    session_id: str,
    token: str | None = Query(default=None),
) -> None:
    """Stream real-time numeric pose/rep telemetry for an active session."""
    user_id = _authenticate_ws(websocket, token)
    if not user_id:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    await websocket.accept()
    broker = websocket.app.state.stream_broker
    channel = f"telemetry:{user_id}:{session_id}"
    queue = broker.subscribe(channel)

    async def reader() -> None:
        while True:
            raw = await websocket.receive_text()
            data = json.loads(raw)
            if isinstance(data, dict):
                await broker.publish(channel, data)

    reader_task = asyncio.create_task(reader())
    try:
        while True:
            if reader_task.done():
                reader_task.result()
            try:
                event = await asyncio.wait_for(queue.get(), timeout=1.0)
                await websocket.send_json({"type": "telemetry", "payload": event})
            except TimeoutError:
                continue
    except WebSocketDisconnect:
        pass
    finally:
        reader_task.cancel()
        broker.unsubscribe(channel, queue)


@router.get("/api/v1/events/jobs/{job_id}", tags=["realtime"])
async def stream_job_events(
    job_id: str,
    user_id: AuthUserDep,
    db: DbDep,
    broker: BrokerDep,
) -> StreamingResponse:
    """Stream Server-Sent Events (SSE) for an async PDF report job."""
    job = await db.get(ReportJobModel, job_id)
    if job is None or job.user_id != user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report job not found")

    async def event_stream() -> AsyncGenerator[str, None]:
        initial = {
            "jobId": job.job_id,
            "status": job.status,
            "filename": job.filename,
            "error": job.error,
        }
        yield f"data: {json.dumps(initial)}\n\n"
        if job.status in ("completed", "failed"):
            return

        queue = broker.subscribe(f"job:{job_id}")
        try:
            for _ in range(30):
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=1.0)
                    yield f"data: {json.dumps(event)}\n\n"
                    if event.get("status") in ("completed", "failed"):
                        return
                except TimeoutError:
                    continue
        finally:
            broker.unsubscribe(f"job:{job_id}", queue)

    return StreamingResponse(event_stream(), media_type="text/event-stream")
