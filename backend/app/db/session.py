"""Async SQLAlchemy engine and session management."""

import re
from urllib.parse import quote

from sqlalchemy import select
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.config import BACKEND_DIR, Settings
from app.db.models import AppHealthModel, Base


def _sanitize_userinfo_password(url: str) -> str:
    """Percent-encode unescaped special characters in the URI password segment."""
    if "://" not in url:
        return url
    scheme, rest = url.split("://", 1)
    if "@" not in rest:
        return url
    userinfo, hostpart = rest.rsplit("@", 1)
    if ":" not in userinfo:
        return url
    username, raw_password = userinfo.split(":", 1)
    safe_password = re.sub(r"%(?![0-9A-Fa-f]{2})", "%25", raw_password)
    safe_password = quote(safe_password, safe="-_.~%")
    return f"{scheme}://{username}:{safe_password}@{hostpart}"


def normalize_database_url(url: str) -> str:
    """Ensure Supabase Postgres URIs use the async psycopg v3 SQLAlchemy dialect."""
    trimmed = url.strip()
    if not trimmed:
        return f"sqlite+aiosqlite:///{(BACKEND_DIR / 'neuroalign_dev.db').as_posix()}"
    if trimmed.startswith("postgres://"):
        trimmed = "postgresql+psycopg://" + trimmed.removeprefix("postgres://")
    elif trimmed.startswith("postgresql://"):
        trimmed = "postgresql+psycopg://" + trimmed.removeprefix("postgresql://")
    return _sanitize_userinfo_password(trimmed)


def create_engine_and_sessionmaker(
    settings: Settings,
) -> tuple[AsyncEngine, async_sessionmaker[AsyncSession]]:
    """Build an async SQLAlchemy engine configured for Postgres or SQLite."""
    db_url = normalize_database_url(settings.database_url)
    is_sqlite = db_url.startswith("sqlite")
    kwargs: dict = {"echo": settings.debug, "pool_pre_ping": not is_sqlite}
    if not is_sqlite:
        kwargs["pool_size"] = settings.db_pool_size
        kwargs["max_overflow"] = settings.db_max_overflow
        if "pooler.supabase.com" in db_url:
            kwargs["connect_args"] = {"prepare_threshold": None}
    engine = create_async_engine(db_url, **kwargs)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    return engine, session_factory


async def init_db(engine: AsyncEngine, session_factory: async_sessionmaker[AsyncSession]) -> None:
    """Create tables if needed in dev/test and ensure app_health singleton row exists."""
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    async with session_factory() as session:
        existing = await session.execute(select(AppHealthModel).where(AppHealthModel.id == 1))
        if existing.scalar_one_or_none() is None:
            session.add(AppHealthModel(id=1, ok=True))
            await session.commit()
