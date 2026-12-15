"""Shared pytest fixtures using async SQLite, FakeRedis, and signed JWTs."""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta

import fakeredis.aioredis
import jwt
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.config import Settings
from app.database import init_db
from app.main import create_app
from app.services.cache_service import CacheService, StreamBroker
from app.services.ml_service import MLService

TEST_JWT_SECRET = "neuroalign-test-jwt-secret-key-32bytes"


def make_auth_headers(user_id: str, *, expired: bool = False) -> dict[str, str]:
    """Generate a Supabase-style HS256 bearer authorization header."""
    delta = timedelta(minutes=-5) if expired else timedelta(minutes=30)
    token = jwt.encode(
        {
            "sub": user_id,
            "aud": "authenticated",
            "exp": datetime.now(UTC) + delta,
        },
        TEST_JWT_SECRET,
        algorithm="HS256",
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def test_settings() -> Settings:
    """Provide isolated test settings."""
    return Settings(
        _env_file=None,
        database_url="sqlite+aiosqlite:///:memory:",
        supabase_url="",
        supabase_jwt_secret=TEST_JWT_SECRET,
        allow_dev_header_auth=False,
        rate_limit_rpm=120,
    )


@pytest_asyncio.fixture
async def app_instance(test_settings: Settings):
    """Build a FastAPI app wired to an in-memory SQLite DB and FakeRedis."""
    fake_redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    engine: AsyncEngine = create_async_engine(
        test_settings.database_url,
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    await init_db(engine, session_factory)

    app = create_app(settings_override=test_settings, redis_override=fake_redis)
    app.state.settings = test_settings
    app.state.engine = engine
    app.state.session_factory = session_factory
    app.state.cache_service = CacheService(redis_client=fake_redis, default_ttl=300)
    app.state.ml_service = MLService(test_settings.ml_model_path)
    app.state.stream_broker = StreamBroker()

    try:
        yield app
    finally:
        await app.state.cache_service.close()
        await engine.dispose()


@pytest_asyncio.fixture
async def client(app_instance) -> AsyncIterator[AsyncClient]:
    """Async httpx client against the ASGI app."""
    async with AsyncClient(
        transport=ASGITransport(app=app_instance),
        base_url="http://testserver",
    ) as ac:
        yield ac
