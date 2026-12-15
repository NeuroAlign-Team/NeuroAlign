"""Application settings loaded from environment variables."""

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_DIR.parent


class Settings(BaseSettings):
    """Runtime configuration for the NeuroAlign FastAPI service and worker."""

    model_config = SettingsConfigDict(
        env_file=(".env", ".env.local", "../.env.local"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "NeuroAlign API"
    app_version: str = "0.2.0"
    environment: str = "development"
    debug: bool = False

    # Database: Supabase PostgreSQL URL in production, SQLite async fallback for local/tests.
    database_url: str = f"sqlite+aiosqlite:///{(BACKEND_DIR / 'neuroalign_dev.db').as_posix()}"
    db_pool_size: int = 10
    db_max_overflow: int = 10

    # Supabase Auth / JWT verification
    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_jwt_secret: str = ""
    auth_audience: str = "authenticated"
    allow_dev_header_auth: bool = False

    # Redis cache, rate limiting, and worker queue
    redis_url: str = "redis://localhost:6379/0"
    cache_ttl_seconds: int = 300
    rate_limit_rpm: int = 120

    # ML model path (defaults to shared model.json in the repository)
    ml_model_path: str = str(REPO_ROOT / "src" / "ml" / "model.json")
    brand_mark_path: str = str(REPO_ROOT / "public" / "neuroalign-mark.png")

    # CORS
    allowed_origins: list[str] = Field(
        default_factory=lambda: ["http://localhost:3000", "http://127.0.0.1:3000"]
    )
    allowed_methods: list[str] = Field(
        default_factory=lambda: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
    )
    allowed_headers: list[str] = Field(
        default_factory=lambda: ["Authorization", "Content-Type", "X-Dev-User-Id"]
    )


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings."""
    return Settings()
