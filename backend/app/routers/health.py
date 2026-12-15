"""Health and readiness endpoints."""

from fastapi import APIRouter
from sqlalchemy import text

from app.dependencies import CacheDep, DbDep, MLDep
from app.schemas.common import CamelModel

router = APIRouter(tags=["health"])


class HealthResponse(CamelModel):
    """Service readiness status across Postgres, Redis, and ML model."""

    status: str
    database: str
    cache_backend: str
    cache_connected: bool
    ml_ready: bool


@router.get("/health", response_model=HealthResponse)
@router.get("/api/v1/health", response_model=HealthResponse)
async def health_check(db: DbDep, cache: CacheDep, ml: MLDep) -> HealthResponse:
    """Return runtime status of DB, Redis/fallback cache, and Random Forest model."""
    db_status = "ok"
    try:
        await db.execute(text("SELECT 1"))
    except Exception:
        db_status = "error"

    redis_ok = await cache.ping()
    return HealthResponse(
        status="ok" if db_status == "ok" else "degraded",
        database=db_status,
        cache_backend=cache.backend_name,
        cache_connected=redis_ok,
        ml_ready=ml.is_ready,
    )
