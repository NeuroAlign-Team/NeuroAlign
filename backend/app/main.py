"""NeuroAlign FastAPI application factory, lifespan, and middleware."""

from __future__ import annotations

import contextlib
import logging
import math
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from redis.asyncio import Redis

from app.config import Settings, get_settings
from app.database import create_engine_and_sessionmaker, init_db, normalize_database_url
from app.routes_core import router as core_router
from app.routes_reports import router as reports_router
from app.services.cache_service import CacheService, StreamBroker
from app.services.ml_service import MLService

logger = logging.getLogger(__name__)


def _sanitize_json_value(value):
    if isinstance(value, float) and not math.isfinite(value):
        return str(value)
    if isinstance(value, dict):
        return {k: _sanitize_json_value(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_sanitize_json_value(v) for v in value]
    if isinstance(value, tuple):
        return [_sanitize_json_value(v) for v in value]
    return value


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        first_hop = forwarded.split(",", 1)[0].strip()
        if first_hop:
            return first_hop[:64]
    return request.client.host if request.client else "unknown"


def create_app(
    settings_override: Settings | None = None,
    redis_override: Redis | None = None,
) -> FastAPI:
    """Create and configure the NeuroAlign FastAPI application."""
    settings = settings_override or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        engine, session_factory = create_engine_and_sessionmaker(settings)
        db_url = normalize_database_url(settings.database_url)
        await init_db(
            engine,
            session_factory,
            create_tables=not (settings.is_production and db_url.startswith("postgresql")),
        )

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
            except Exception as exc:
                logger.warning(
                    "Startup Redis ping failed (%s); using memory cache.", type(exc).__name__
                )
                with contextlib.suppress(Exception):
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
            with contextlib.suppress(Exception):
                await cache_service.close()
            await engine.dispose()

    is_prod = settings.is_production
    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        lifespan=lifespan,
        docs_url=None if is_prod else "/docs",
        redoc_url=None if is_prod else "/redoc",
        openapi_url=None if is_prod else "/openapi.json",
    )

    @app.exception_handler(RequestValidationError)
    async def safe_validation_exception_handler(
        _request: Request,
        exc: RequestValidationError,
    ) -> JSONResponse:
        safe_errors = []
        for err in exc.errors():
            cleaned = {
                k: _sanitize_json_value(v)
                for k, v in err.items()
                if k != "input"
            }
            safe_errors.append(cleaned)
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            content={"detail": safe_errors},
        )

    @app.middleware("http")
    async def security_and_rate_limit_middleware(request: Request, call_next):
        active_settings: Settings = getattr(request.app.state, "settings", settings)
        content_length_raw = request.headers.get("content-length")
        if content_length_raw is not None:
            try:
                content_length = int(content_length_raw)
            except ValueError:
                return JSONResponse(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    content={"detail": "Invalid Content-Length header"},
                )
            if content_length > active_settings.max_request_body_bytes:
                return JSONResponse(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    content={"detail": "Request payload too large"},
                )

        if request.method in {"POST", "PUT", "PATCH"} and content_length_raw is None:
            raw_body = await request.body()
            if len(raw_body) > active_settings.max_request_body_bytes:
                return JSONResponse(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    content={"detail": "Request payload too large"},
                )

        cache: CacheService | None = getattr(request.app.state, "cache_service", None)
        if (
            cache is not None
            and request.method != "OPTIONS"
            and active_settings.ip_rate_limit_rpm > 0
        ):
            ip = _client_ip(request)
            limit_result = await cache.allow_request(
                subject=f"ip:{ip}",
                limit=active_settings.ip_rate_limit_rpm,
                window_seconds=60,
            )
            if not limit_result.allowed:
                return JSONResponse(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    content={"detail": "Too many requests"},
                    headers={"Retry-After": str(limit_result.retry_after_seconds)},
                )

        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault(
            "Permissions-Policy",
            "camera=(self), microphone=(), geolocation=(), payment=(), usb=()",
        )
        if request.url.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
            response.headers.setdefault(
                "Content-Security-Policy",
                "default-src 'none'; frame-ancestors 'none'",
            )
        return response

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_credentials=False,
        allow_methods=settings.allowed_methods,
        allow_headers=settings.cors_headers,
    )

    app.include_router(core_router)
    app.include_router(reports_router)

    return app


app = create_app()
