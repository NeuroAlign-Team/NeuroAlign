"""FastAPI dependency injection for DB, cache, ML, auth, and rate limiting."""

from __future__ import annotations

from collections.abc import AsyncGenerator
from typing import Annotated

import jwt
from fastapi import Depends, Header, HTTPException, Request, status
from jwt import PyJWKClient
from jwt.exceptions import PyJWTError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings, get_settings
from app.services.cache_service import CacheService
from app.services.ml_service import MLService
from app.services.stream_service import StreamBroker

_jwks_clients: dict[str, PyJWKClient] = {}


def _get_jwks_client(supabase_url: str) -> PyJWKClient:
    jwks_url = f"{supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json"
    client = _jwks_clients.get(jwks_url)
    if client is None:
        client = PyJWKClient(jwks_url)
        _jwks_clients[jwks_url] = client
    return client


def decode_supabase_token(token: str, settings: Settings) -> dict:
    """Decode and verify a Supabase access JWT using asymmetric JWKS or HMAC secret."""
    header = jwt.get_unverified_header(token)
    alg = str(header.get("alg") or "").upper()

    if alg in {"RS256", "ES256"} and settings.supabase_url:
        jwks_client = _get_jwks_client(settings.supabase_url)
        signing_key = jwks_client.get_signing_key_from_jwt(token)
        return jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256", "ES256"],
            audience=settings.auth_audience,
        )

    if settings.supabase_jwt_secret and (alg == "HS256" or not alg):
        return jwt.decode(
            token,
            settings.supabase_jwt_secret,
            algorithms=["HS256"],
            audience=settings.auth_audience,
        )

    if settings.supabase_url and alg not in {"HS256"}:
        jwks_client = _get_jwks_client(settings.supabase_url)
        signing_key = jwks_client.get_signing_key_from_jwt(token)
        return jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256", "ES256"],
            audience=settings.auth_audience,
        )

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Token verification is not configured on the server",
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_app_settings(request: Request) -> Settings:
    """Return active Settings from app state or fallback to global cached settings."""
    settings = getattr(request.app.state, "settings", None)
    return settings if isinstance(settings, Settings) else get_settings()


async def get_db(request: Request) -> AsyncGenerator[AsyncSession, None]:
    """Yield an async SQLAlchemy session with automatic rollback on failure."""
    session_factory = request.app.state.session_factory
    async with session_factory() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise


def get_cache(request: Request) -> CacheService:
    """Return shared Redis/memory CacheService."""
    return request.app.state.cache_service


def get_ml_service(request: Request) -> MLService:
    """Return preloaded MLService."""
    return request.app.state.ml_service


def get_stream_broker(request: Request) -> StreamBroker:
    """Return shared WebSocket/SSE StreamBroker."""
    return request.app.state.stream_broker


async def get_current_user_id(
    request: Request,
    authorization: Annotated[str | None, Header()] = None,
    x_dev_user_id: Annotated[str | None, Header()] = None,
) -> str:
    """Verify Supabase JWT bearer token and return the authenticated user's UUID/sub."""
    settings = get_app_settings(request)
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
        if not token:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Empty bearer token",
                headers={"WWW-Authenticate": "Bearer"},
            )
        try:
            payload = decode_supabase_token(token, settings)
            sub = payload.get("sub")
            if not isinstance(sub, str) or not sub.strip():
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Token missing subject",
                )
            return sub
        except PyJWTError as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or expired credentials",
                headers={"WWW-Authenticate": "Bearer"},
            ) from exc

    if settings.allow_dev_header_auth and x_dev_user_id and x_dev_user_id.strip():
        return x_dev_user_id.strip()

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authentication required",
        headers={"WWW-Authenticate": "Bearer"},
    )


async def enforce_rate_limit(
    request: Request,
    user_id: Annotated[str, Depends(get_current_user_id)],
    cache: Annotated[CacheService, Depends(get_cache)],
) -> str:
    """Apply sliding-window per-user rate limiting and return the user_id."""
    settings = get_app_settings(request)
    result = await cache.allow_request(
        subject=f"user:{user_id}",
        limit=settings.rate_limit_rpm,
        window_seconds=60,
    )
    if not result.allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Rate limit exceeded",
            headers={"Retry-After": str(result.retry_after_seconds)},
        )
    return user_id


DbDep = Annotated[AsyncSession, Depends(get_db)]
CacheDep = Annotated[CacheService, Depends(get_cache)]
MLDep = Annotated[MLService, Depends(get_ml_service)]
BrokerDep = Annotated[StreamBroker, Depends(get_stream_broker)]
AuthUserDep = Annotated[str, Depends(enforce_rate_limit)]
