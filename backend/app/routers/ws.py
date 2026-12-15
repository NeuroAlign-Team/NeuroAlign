"""Real-time WebSocket telemetry stream and SSE job-status routes."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncGenerator

from fastapi import APIRouter, HTTPException, Query, WebSocket, WebSocketDisconnect, status
from fastapi.responses import StreamingResponse
from jwt.exceptions import PyJWTError

from app.db.models import ReportJobModel
from app.dependencies import AuthUserDep, BrokerDep, DbDep, decode_supabase_token

router = APIRouter(tags=["realtime"])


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
    auth_header = websocket.headers.get("authorization")
    bearer = (
        auth_header[7:].strip()
        if auth_header and auth_header.lower().startswith("bearer ")
        else token
    )
    user_id = _authenticate_ws(websocket, bearer)
    if user_id is None:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    broker = websocket.app.state.stream_broker
    channel = f"telemetry:{user_id}:{session_id}"
    queue = broker.subscribe(channel)
    await websocket.accept()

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


@router.get("/api/v1/events/jobs/{job_id}")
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
