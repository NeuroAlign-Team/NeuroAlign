"""NeuroAlign FastAPI application factory, lifespan, and middleware."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from redis.asyncio import Redis

from app.config import Settings, get_settings
from app.db.session import create_engine_and_sessionmaker, init_db
from app.routers import health, ml, patients, plans, reports, sessions, ws
from app.services.cache_service import CacheService
from app.services.ml_service import MLService
from app.services.stream_service import StreamBroker


def create_app(
    settings_override: Settings | None = None,
    redis_override: Redis | None = None,
) -> FastAPI:
    """Create and configure the NeuroAlign FastAPI application."""
    settings = settings_override or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        engine, session_factory = create_engine_and_sessionmaker(settings)
        await init_db(engine, session_factory)

        redis_client: Redis | None = redis_override
        if redis_client is None and settings.redis_url:
            candidate = Redis.from_url(
                settings.redis_url,
                decode_responses=True,
                socket_connect_timeout=0.5,
                socket_timeout=0.5,
            )
            try:
                await candidate.ping()
                redis_client = candidate
            except Exception:
                await candidate.aclose()
                redis_client = None

        cache_service = CacheService(
            redis_client=redis_client,
            default_ttl=settings.cache_ttl_seconds,
        )
        ml_service = MLService(settings.ml_model_path)
        stream_broker = StreamBroker()

        app.state.settings = settings
        app.state.engine = engine
        app.state.session_factory = session_factory
        app.state.cache_service = cache_service
        app.state.ml_service = ml_service
        app.state.stream_broker = stream_broker

        try:
            yield
        finally:
            await cache_service.close()
            await engine.dispose()

    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_credentials=True,
        allow_methods=settings.allowed_methods,
        allow_headers=settings.allowed_headers,
    )

    app.include_router(health.router)
    app.include_router(patients.router)
    app.include_router(plans.router)
    app.include_router(sessions.router)
    app.include_router(ml.router)
    app.include_router(reports.router)
    app.include_router(ws.router)

    return app


app = create_app()
