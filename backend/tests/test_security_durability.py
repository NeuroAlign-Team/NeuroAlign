"""Penetration, OWASP security, bounds fuzzing, and durability tests."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta

import jwt
import pytest
from fastapi.testclient import TestClient
from httpx import AsyncClient
from redis.exceptions import RedisError
from starlette.websockets import WebSocketDisconnect

from app.config import Settings
from app.database import ReportJobModel, normalize_database_url
from app.main import create_app
from app.services.cache_service import MAX_MEMORY_KEYS, CacheService
from app.worker import process_report_job
from tests.conftest import TEST_JWT_SECRET, make_auth_headers
from tests.test_api import _sample_profile, _sample_session


def _raw_token(payload: dict, secret: str = TEST_JWT_SECRET, alg: str = "HS256") -> str:
    if alg == "none":
        return jwt.encode(payload, None, algorithm="none")  # type: ignore[arg-type]
    return jwt.encode(payload, secret, algorithm=alg)


@pytest.mark.asyncio
async def test_jwt_penetration_vectors_rejected(app_instance, client: AsyncClient) -> None:
    now = datetime.now(UTC)
    exp_ok = now + timedelta(minutes=10)
    wrong_secret = "wrong-secret-key-at-least-32-bytes"
    tok_none = _raw_token({"sub": "u1", "aud": "authenticated", "exp": exp_ok}, alg="none")
    tok_bad_sig = _raw_token(
        {"sub": "u1", "aud": "authenticated", "exp": exp_ok}, secret=wrong_secret
    )
    tok_hs512 = _raw_token(
        {"sub": "u1", "aud": "authenticated", "exp": exp_ok}, secret="x" * 64, alg="HS512"
    )
    tok_no_exp = _raw_token({"sub": "u1", "aud": "authenticated"})
    tok_no_sub = _raw_token({"aud": "authenticated", "exp": exp_ok})
    tok_blank_sub = _raw_token({"sub": "   ", "aud": "authenticated", "exp": exp_ok})
    tok_bad_aud = _raw_token({"sub": "u1", "aud": "wrong-aud", "exp": exp_ok})
    vectors = [
        {"Authorization": "Bearer "},
        {"Authorization": "Bearer not-a-jwt"},
        {"Authorization": f"Bearer {'a' * 9000}"},
        {"Authorization": f"Bearer {tok_none}"},
        {"Authorization": f"Bearer {tok_bad_sig}"},
        {"Authorization": f"Bearer {tok_hs512}"},
        {"Authorization": f"Bearer {tok_no_exp}"},
        {"Authorization": f"Bearer {tok_no_sub}"},
        {"Authorization": f"Bearer {tok_blank_sub}"},
        {"Authorization": f"Bearer {tok_bad_aud}"},
        {"X-Dev-User-Id": "user-a"},
    ]

    for hdrs in vectors:
        resp = await client.get("/api/v1/patient/profile", headers=hdrs)
        assert resp.status_code == 401
        assert resp.headers.get("www-authenticate") == "Bearer"

    # Issuer validation when supabase_url is configured.
    app_instance.state.settings = Settings(
        _env_file=None,
        database_url="sqlite+aiosqlite:///:memory:",
        supabase_url="https://example.supabase.co",
        supabase_jwt_secret=TEST_JWT_SECRET,
    )
    bad_iss = _raw_token(
        {
            "sub": "u1",
            "aud": "authenticated",
            "iss": "https://evil.example.com/auth/v1",
            "exp": exp_ok,
        }
    )
    bad_iss_resp = await client.get(
        "/api/v1/patient/profile",
        headers={"Authorization": f"Bearer {bad_iss}"},
    )
    assert bad_iss_resp.status_code == 401

    good_iss = _raw_token(
        {
            "sub": "u1",
            "aud": "authenticated",
            "iss": "https://example.supabase.co/auth/v1",
            "exp": exp_ok,
        }
    )
    good_iss_resp = await client.get(
        "/api/v1/patient/profile",
        headers={"Authorization": f"Bearer {good_iss}"},
    )
    assert good_iss_resp.status_code == 200


def test_production_guardrails_and_docs_disabled() -> None:
    with pytest.raises(ValueError, match="ALLOW_DEV_HEADER_AUTH"):
        Settings(
            _env_file=None,
            environment="production",
            allow_dev_header_auth=True,
            supabase_url="https://demo.supabase.co",
        )
    with pytest.raises(ValueError, match="DEBUG"):
        Settings(
            _env_file=None,
            environment="production",
            debug=True,
            supabase_url="https://demo.supabase.co",
        )
    with pytest.raises(ValueError, match="JWT verification"):
        Settings(
            _env_file=None,
            environment="production",
            supabase_url="",
            supabase_jwt_secret="",
        )

    prod_settings = Settings(
        _env_file=None,
        environment="production",
        database_url="sqlite+aiosqlite:///:memory:",
        supabase_url="https://demo.supabase.co",
        redis_url="",
    )
    assert "X-Dev-User-Id" not in prod_settings.cors_headers
    assert "sslmode=require" in normalize_database_url(
        "postgresql://u:p@db.supabase.co:5432/postgres"
    )

    prod_app = create_app(settings_override=prod_settings)
    with TestClient(prod_app) as tc:
        assert tc.get("/docs").status_code == 404
        assert tc.get("/redoc").status_code == 404
        assert tc.get("/openapi.json").status_code == 404


@pytest.mark.asyncio
async def test_injection_bounds_nan_and_payload_limits(client: AsyncClient) -> None:
    headers = make_auth_headers("sec-user")

    # Reject NaN / Infinity floats cleanly with 422.
    nan_body = (
        b'{"peakLean": NaN, "peakShrug": 1.0, "minTorso": 1.0, '
        b'"peakArm": 45.0, "durationMs": 1000.0, "riseSpeed": 40.0}'
    )
    nan_resp = await client.post(
        "/api/v1/ml/predict",
        headers={**headers, "Content-Type": "application/json"},
        content=nan_body,
    )
    assert nan_resp.status_code == 422

    # Reject path-traversal, SQLi-shaped IDs, and overflow timestamps.
    bad_ids = [
        "../secret",
        "<script>alert(1)</script>",
        "id'; DROP TABLE session_summaries;--",
    ]
    for bad_id in bad_ids:
        bad_sess = _sample_session(bad_id)
        resp = await client.post("/api/v1/sessions", headers=headers, json=bad_sess)
        assert resp.status_code == 422

    overflow_sess = _sample_session("sess-over", startedAt=9_999_999_999_999_999)
    over_resp = await client.post("/api/v1/sessions", headers=headers, json=overflow_sess)
    assert over_resp.status_code == 422

    too_many_reps = _sample_session(
        "sess-dos",
        reps=[
            {
                "index": i + 1,
                "t": 1000 + i,
                "valid": True,
                "reasons": [],
                "peakArm": 80,
                "peakLean": 2,
                "peakShrug": 2,
                "minTorso": 1.0,
                "durationMs": 1500,
                "riseSpeed": 40,
            }
            for i in range(501)
        ],
    )
    dos_resp = await client.post("/api/v1/sessions", headers=headers, json=too_many_reps)
    assert dos_resp.status_code == 422

    # SQL injection payload in search query is harmless and returns 200.
    sqli_search = await client.get(
        "/api/v1/sessions/search",
        headers=headers,
        params={"q": "' OR 1=1; DROP TABLE session_summaries; --"},
    )
    assert sqli_search.status_code == 200
    assert sqli_search.json()["total"] == 0

    # High riseSpeed bursts (~50,000 deg/s from brief frame deltas) persist cleanly.
    high_speed = _sample_session("sess-fast")
    high_speed["reps"][0]["riseSpeed"] = 47271.54
    fast_resp = await client.post("/api/v1/sessions", headers=headers, json=high_speed)
    assert fast_resp.status_code == 201
    listed = await client.get("/api/v1/sessions", headers=headers)
    assert listed.status_code == 200 and listed.json()[0]["reps"][0]["riseSpeed"] == 47271.54

    # Oversized body triggers 413 Content Too Large before parsing.
    oversized = await client.post(
        "/api/v1/ml/predict/batch",
        headers=headers,
        content=b"{" + b" " * 2_200_000 + b"}",
    )
    assert oversized.status_code == 413


@pytest.mark.asyncio
async def test_pdf_handles_unicode_and_control_chars_safely(client: AsyncClient) -> None:
    headers = make_auth_headers("unicode-pdf")
    resp = await client.post(
        "/api/v1/reports/session",
        headers=headers,
        json={
            "summary": _sample_session("sess-uni"),
            "modeName": "பக்கவாதம்\r\n\x00 Stroke · Care",
            "exerciseName": "முன்புறக் கை 🎉 Raise",
            "side": "left",
        },
    )
    assert resp.status_code == 200
    assert resp.content.startswith(b"%PDF-")


@pytest.mark.asyncio
async def test_security_headers_ip_ratelimit_and_degraded_health(
    app_instance, client: AsyncClient
) -> None:
    health = await client.get("/api/v1/health")
    assert health.status_code == 200
    assert health.headers["x-content-type-options"] == "nosniff"
    assert health.headers["x-frame-options"] == "DENY"
    assert "camera=(self)" in health.headers["permissions-policy"]
    assert health.headers["cache-control"] == "no-store"

    # Simulate database failure -> must return 503 Service Unavailable, never 200.
    class BrokenSession:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def execute(self, *_args, **_kwargs):
            raise RuntimeError("Database unreachable")

        async def rollback(self):
            return None

    original_factory = app_instance.state.session_factory
    app_instance.state.session_factory = lambda: BrokenSession()
    try:
        degraded = await client.get("/api/v1/health")
        assert degraded.status_code == 503
        assert degraded.json()["status"] == "degraded"
        assert degraded.json()["database"] == "error"
    finally:
        app_instance.state.session_factory = original_factory

    # Pre-auth IP rate limit blocks unauthenticated flood (2 prior calls already recorded).
    app_instance.state.settings.ip_rate_limit_rpm = 3
    assert (await client.get("/health")).status_code == 200
    throttled = await client.get("/health")
    assert throttled.status_code == 429
    assert "Retry-After" in throttled.headers


@pytest.mark.asyncio
async def test_cache_corruption_recovery_and_redis_circuit_breaker(
    app_instance, client: AsyncClient
) -> None:
    headers = make_auth_headers("cache-resilient")
    await client.put("/api/v1/patient/profile", headers=headers, json=_sample_profile())
    await client.post("/api/v1/sessions", headers=headers, json=_sample_session("sess-cr"))

    # Inject corrupted JSON schema into cache -> services recover cleanly from Postgres.
    cache: CacheService = app_instance.state.cache_service
    await cache.set_json("neuroalign:patient:cache-resilient:profile", {"corrupt": True})
    await cache.set_json("neuroalign:sessions:cache-resilient:recent", [{"bad": 1}])

    prof = await client.get("/api/v1/patient/profile", headers=headers)
    assert prof.status_code == 200 and prof.json()["condition"] == "stroke"
    sess = await client.get("/api/v1/sessions", headers=headers)
    assert sess.status_code == 200 and sess.json()[0]["id"] == "sess-cr"

    # Broken Redis trips circuit breaker cleanly and falls back to bounded memory store.
    class FailingRedis:
        async def ping(self):
            raise RedisError("down")

        async def get(self, _k):
            raise RedisError("down")

        async def setex(self, _k, _t, _v):
            raise RedisError("down")

        async def delete(self, *_k):
            raise RedisError("down")

        async def incr(self, _k):
            raise RedisError("down")

        async def aclose(self):
            raise OSError("close failed")

    resilient = CacheService(redis_client=FailingRedis(), default_ttl=30)  # type: ignore[arg-type]
    assert await resilient.ping() is False
    await resilient.set_json("k1", {"ok": 1})
    assert await resilient.get_json("k1") == {"ok": 1}
    await resilient.delete_keys("k1")
    for idx in range(MAX_MEMORY_KEYS + 5):
        await resilient.allow_request(f"u-{idx}", limit=5)
    assert len(resilient._memory_windows) <= MAX_MEMORY_KEYS
    await resilient.close()


@pytest.mark.asyncio
async def test_worker_atomic_claim_and_error_sanitization(app_instance) -> None:
    async with app_instance.state.session_factory() as db:
        db.add(
            ReportJobModel(
                job_id="bad-job-1",
                user_id="job-owner",
                kind="session",
                status="queued",
                payload_json={"invalid": "payload"},
            )
        )
        await db.commit()

    await process_report_job(
        "bad-job-1",
        app_instance.state.session_factory,
        app_instance.state.settings,
        app_instance.state.stream_broker,
    )
    # Second run is a no-op because status is no longer 'queued'.
    await process_report_job(
        "bad-job-1",
        app_instance.state.session_factory,
        app_instance.state.settings,
        app_instance.state.stream_broker,
    )

    async with app_instance.state.session_factory() as db:
        job = await db.get(ReportJobModel, "bad-job-1")
        assert job is not None
        assert job.status == "failed"
        assert job.error == "Report generation failed."


def test_websocket_security_origin_and_malformed_frames(app_instance) -> None:
    token = make_auth_headers("ws-sec")["Authorization"].split(" ", 1)[1]
    with TestClient(app_instance) as tc:
        # Cross-origin WebSocket rejected.
        with (
            pytest.raises(WebSocketDisconnect),
            tc.websocket_connect(
                f"/api/v1/ws/telemetry/sess-1?token={token}",
                headers={"Origin": "https://evil.example.com"},
            ),
        ):
            pass

        # Invalid session_id pattern rejected.
        with (
            pytest.raises(WebSocketDisconnect),
            tc.websocket_connect(f"/api/v1/ws/telemetry/bad$id?token={token}"),
        ):
            pass

        # Malformed JSON closed safely without server exception.
        with tc.websocket_connect(f"/api/v1/ws/telemetry/sess-1?token={token}") as ws:
            ws.send_text("{not-json")
            with pytest.raises(WebSocketDisconnect):
                ws.receive_text()

        # Oversized frame rejected.
        with tc.websocket_connect(f"/api/v1/ws/telemetry/sess-1?token={token}") as ws:
            ws.send_text(json.dumps({"pad": "x" * 5000}))
            with pytest.raises(WebSocketDisconnect):
                ws.receive_text()


@pytest.mark.asyncio
async def test_dev_header_auth_blocked_in_production_and_works_in_dev() -> None:
    dev_settings = Settings(
        _env_file=None,
        database_url="sqlite+aiosqlite:///:memory:",
        allow_dev_header_auth=True,
        supabase_url="",
        supabase_jwt_secret="",
        redis_url="",
    )
    app = create_app(settings_override=dev_settings)
    with TestClient(app) as tc:
        res = tc.get("/api/v1/patient/profile", headers={"X-Dev-User-Id": "dev-patient-1"})
        assert res.status_code == 200
        bad = tc.get("/api/v1/patient/profile", headers={"X-Dev-User-Id": "bad;user"})
        assert bad.status_code == 401
