"""Async background worker for report generation and compute jobs."""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime

from redis.asyncio import Redis
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings, get_settings
from app.database import ReportJobModel, create_engine_and_sessionmaker
from app.schemas import ProgressReportRequest, SessionReportRequest
from app.services.cache_service import CacheService, StreamBroker
from app.services.pdf_service import build_progress_pdf, build_session_pdf

logger = logging.getLogger(__name__)


def _safe_date_tag(ts_ms: int) -> str:
    try:
        return datetime.fromtimestamp(ts_ms / 1000.0, tz=UTC).strftime("%Y-%m-%d")
    except (OverflowError, OSError, ValueError):
        return datetime.now(UTC).strftime("%Y-%m-%d")


async def process_report_job(
    job_id: str,
    session_factory: async_sessionmaker[AsyncSession],
    settings: Settings,
    broker: StreamBroker | None = None,
) -> None:
    """Execute a queued PDF report job atomically and persist status and bytes."""
    async with session_factory() as db:
        claim_stmt = (
            update(ReportJobModel)
            .where(ReportJobModel.job_id == job_id, ReportJobModel.status == "queued")
            .values(status="processing", updated_at=datetime.now(UTC))
        )
        claimed = await db.execute(claim_stmt)
        if not claimed.rowcount:
            await db.rollback()
            return
        await db.commit()

        job = await db.get(ReportJobModel, job_id)
        if job is None:
            return

        if broker is not None:
            await broker.publish(f"job:{job_id}", {"jobId": job_id, "status": "processing"})

        try:
            if job.kind == "session":
                req = SessionReportRequest.model_validate(job.payload_json)
                pdf_bytes = await asyncio.to_thread(
                    build_session_pdf,
                    req,
                    settings.brand_mark_path,
                )
                date_tag = _safe_date_tag(req.summary.started_at)
                job.filename = f"neuroalign-session-{date_tag}.pdf"
            else:
                req = ProgressReportRequest.model_validate(job.payload_json)
                pdf_bytes = await asyncio.to_thread(
                    build_progress_pdf,
                    req,
                    settings.brand_mark_path,
                )
                date_tag = datetime.now(UTC).strftime("%Y-%m-%d")
                job.filename = f"neuroalign-progress-{date_tag}.pdf"

            job.pdf_bytes = pdf_bytes
            job.status = "completed"
            job.error = None
        except Exception:  # pragma: no cover - defensive persistence
            logger.exception("Report job %s failed", job_id)
            await db.rollback()
            job = await db.get(ReportJobModel, job_id)
            if job is None:
                return
            job.status = "failed"
            job.error = "Report generation failed."
        finally:
            job.updated_at = datetime.now(UTC)
            committed = False
            try:
                await db.commit()
                committed = True
            except Exception:
                logger.exception("Failed to commit status update for report job %s", job_id)
                await db.rollback()
            if committed and broker is not None:
                await broker.publish(
                    f"job:{job_id}",
                    {
                        "jobId": job_id,
                        "status": job.status,
                        "filename": job.filename,
                        "error": job.error,
                    },
                )


async def run_worker_loop(poll_interval_seconds: float = 0.5) -> None:  # pragma: no cover
    """Continuously drain queued report jobs from Redis Streams."""
    settings = get_settings()
    if not settings.redis_url.strip():
        logger.warning("Worker started with empty REDIS_URL; exiting cleanly.")
        return
    engine, session_factory = create_engine_and_sessionmaker(settings)
    redis_client = Redis.from_url(
        settings.redis_url,
        decode_responses=True,
        socket_connect_timeout=1.0,
        socket_timeout=2.0,
    )
    cache = CacheService(redis_client=redis_client, default_ttl=settings.cache_ttl_seconds)
    logger.info("NeuroAlign worker started (cache=%s)", cache.backend_name)
    try:
        while True:
            try:
                job_ids = await cache.pop_report_jobs(count=10)
                for job_id in job_ids:
                    await process_report_job(job_id, session_factory, settings)
                if not job_ids:
                    await asyncio.sleep(poll_interval_seconds)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Worker loop iteration failed; retrying after backoff")
                await asyncio.sleep(max(1.0, poll_interval_seconds * 4))
    finally:
        await cache.close()
        await engine.dispose()


if __name__ == "__main__":  # pragma: no cover
    asyncio.run(run_worker_loop())
