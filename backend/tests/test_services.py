"""Focused unit and edge-case tests for cache, plans, sessions, patients, and jobs."""

from __future__ import annotations

import pytest
from httpx import AsyncClient

from app.schemas.patient import (
    PatientProfilePayload,
    SessionCheckinResponse,
)
from app.schemas.session import SessionSummaryPayload
from app.services.cache_service import CacheService
from app.services.ml_service import MLService
from app.services.plan_service import make_patient_plan
from tests.conftest import make_auth_headers
from tests.test_api import _sample_profile, _sample_session


@pytest.mark.asyncio
async def test_memory_fallback_cache_and_redis_queue() -> None:
    mem_cache = CacheService(redis_client=None, default_ttl=10)
    assert mem_cache.backend_name == "memory"
    assert await mem_cache.ping() is False

    await mem_cache.set_json("k1", {"x": 1}, ttl_seconds=10)
    assert await mem_cache.get_json("k1") == {"x": 1}
    await mem_cache.delete_keys("k1")
    assert await mem_cache.get_json("k1") is None

    ok = await mem_cache.allow_request("m1", limit=1, window_seconds=60)
    blocked = await mem_cache.allow_request("m1", limit=1, window_seconds=60)
    assert ok.allowed is True
    assert blocked.allowed is False

    await mem_cache.enqueue_report_job("j1")
    assert await mem_cache.pop_report_jobs(count=5) == ["j1"]
    assert await mem_cache.pop_report_jobs(count=5) == []


@pytest.mark.asyncio
async def test_patient_and_session_update_and_cache_paths(client: AsyncClient) -> None:
    headers = make_auth_headers("update-user")

    no_consent = await client.put(
        "/api/v1/patient/profile",
        headers=headers,
        json=_sample_profile(consent=False),
    )
    assert no_consent.status_code == 400

    first = await client.put(
        "/api/v1/patient/profile",
        headers=headers,
        json=_sample_profile(painToday=2),
    )
    assert first.status_code == 200
    updated = await client.put(
        "/api/v1/patient/profile",
        headers=headers,
        json=_sample_profile(painToday=4, baselineAngle=90),
    )
    assert updated.status_code == 200
    assert updated.json()["painToday"] == 4

    sess = _sample_session("sess-upd", formScore=88, trueReps=7, blockedReps=1)
    assert (await client.post("/api/v1/sessions", headers=headers, json=sess)).status_code == 201
    sess_v2 = _sample_session("sess-upd", formScore=92, trueReps=8, blockedReps=0)
    assert (await client.post("/api/v1/sessions", headers=headers, json=sess_v2)).status_code == 201

    # List twice to exercise DB read + Redis cache hit.
    l1 = await client.get("/api/v1/sessions", headers=headers)
    l2 = await client.get("/api/v1/sessions", headers=headers)
    assert l1.status_code == 200 and l2.status_code == 200
    assert l2.json()[0]["formScore"] == 92

    fetched = await client.get("/api/v1/sessions/sess-upd", headers=headers)
    assert fetched.status_code == 200
    assert fetched.json()["trueReps"] == 8
    assert (await client.get("/api/v1/sessions/missing", headers=headers)).status_code == 404

    # Create and update check-in, then list twice for cache path.
    chk_payload = {
        "sessionId": "sess-upd",
        "side": "left",
        "seated": True,
        "painAfter": 3,
        "difficulty": 2,
    }
    assert (
        await client.post("/api/v1/patient/checkins", headers=headers, json=chk_payload)
    ).status_code == 201
    chk_payload["painAfter"] = 2
    assert (
        await client.post("/api/v1/patient/checkins", headers=headers, json=chk_payload)
    ).status_code == 201

    c1 = await client.get("/api/v1/patient/checkins", headers=headers)
    c2 = await client.get("/api/v1/patient/checkins", headers=headers)
    assert c1.status_code == 200 and c2.status_code == 200
    assert c2.json()[0]["painAfter"] == 2

    filtered = await client.get(
        "/api/v1/sessions/search",
        headers=headers,
        params={"mode": "stroke", "exercise": "front_raise", "min_form_score": 90},
    )
    assert filtered.status_code == 200
    assert filtered.json()["total"] == 1


def test_adaptive_plan_safety_and_trend_branches() -> None:
    assert make_patient_plan(None, 80, "stroke", "front_raise", [], []) is None

    paused_profile = PatientProfilePayload.model_validate(_sample_profile(painToday=8))
    paused = make_patient_plan(paused_profile, 80, "stroke", "front_raise", [], [])
    assert paused is not None and paused.status == "paused" and paused.adjustment == "pain"

    moderate_profile = PatientProfilePayload.model_validate(_sample_profile(painToday=4))
    pain_mod = make_patient_plan(moderate_profile, 80, "stroke", "front_raise", [], [])
    assert pain_mod is not None and pain_mod.adjustment == "pain" and pain_mod.sets == 1

    base_profile = PatientProfilePayload.model_validate(_sample_profile(painToday=1))
    sessions = [
        SessionSummaryPayload.model_validate(
            _sample_session(f"r-{i}", startedAt=1000 + i * 10, formScore=70 - i * 10)
        )
        for i in range(3)
    ]
    # Recent session has lower formScore (50 vs 70) -> reduce.
    checkins = [
        SessionCheckinResponse(
            sessionId=f"r-{i}",
            side="left",
            seated=True,
            painAfter=2,
            difficulty=2,
            createdAt=2000 + i,
        )
        for i in range(3)
    ]
    reduced = make_patient_plan(base_profile, 80, "stroke", "front_raise", sessions, checkins)
    assert reduced is not None and reduced.adjustment == "reduce"

    # High pain on latest check-in pauses plan.
    checkins[2].pain_after = 8
    pain_paused = make_patient_plan(base_profile, 80, "stroke", "front_raise", sessions, checkins)
    assert pain_paused is not None and pain_paused.status == "paused"

    # Posture blocks trigger posture focus when form isn't falling.
    steady_sessions = [
        SessionSummaryPayload.model_validate(
            _sample_session(f"p-{i}", startedAt=1000 + i * 10, formScore=75)
        )
        for i in range(3)
    ]
    steady_checkins = [
        SessionCheckinResponse(
            sessionId=f"p-{i}",
            side="left",
            seated=True,
            painAfter=2,
            difficulty=2,
            createdAt=2000 + i,
        )
        for i in range(3)
    ]
    posture = make_patient_plan(
        base_profile, 80, "stroke", "front_raise", steady_sessions, steady_checkins
    )
    assert posture is not None and posture.adjustment == "posture"


@pytest.mark.asyncio
async def test_report_job_errors_and_progress_job(app_instance, client: AsyncClient) -> None:
    headers = make_auth_headers("job-user")
    other_headers = make_auth_headers("other-job-user")

    bad_session = await client.post(
        "/api/v1/reports/jobs", headers=headers, json={"kind": "session"}
    )
    assert bad_session.status_code == 400
    bad_prog = await client.post("/api/v1/reports/jobs", headers=headers, json={"kind": "progress"})
    assert bad_prog.status_code == 400

    job_resp = await client.post(
        "/api/v1/reports/jobs",
        headers=headers,
        json={
            "kind": "progress",
            "progressReport": {
                "profile": _sample_profile(),
                "entries": [],
                "trend": "insufficient",
            },
        },
    )
    assert job_resp.status_code == 202
    job_id = job_resp.json()["jobId"]

    # Verify 409 Conflict for an uncompleted queued job row.
    from app.db.models import ReportJobModel

    async with app_instance.state.session_factory() as db:
        db.add(
            ReportJobModel(
                job_id="queued-only",
                user_id="job-user",
                kind="progress",
                status="queued",
                payload_json={},
            )
        )
        await db.commit()
    not_ready = await client.get("/api/v1/reports/jobs/queued-only/download", headers=headers)
    assert not_ready.status_code == 409

    # Job queued via POST /reports/jobs executes via background task + Redis Stream.
    popped = await app_instance.state.cache_service.pop_report_jobs(count=10)
    assert job_id in popped
    done_download = await client.get(f"/api/v1/reports/jobs/{job_id}/download", headers=headers)
    assert done_download.status_code == 200 and done_download.content.startswith(b"%PDF-")

    # Another user cannot inspect or download this job.
    other_status = await client.get(f"/api/v1/reports/jobs/{job_id}", headers=other_headers)
    assert other_status.status_code == 404
    assert (
        await client.get(f"/api/v1/reports/jobs/{job_id}/download", headers=other_headers)
    ).status_code == 404


def test_ml_service_missing_model_returns_unknown(tmp_path) -> None:
    ml = MLService(tmp_path / "does-not-exist.json")
    assert ml.is_ready is False
    from app.schemas.ml import PredictRepRequest

    res = ml.predict_rep(
        PredictRepRequest(
            peakLean=1.0,
            peakShrug=1.0,
            minTorso=1.0,
            peakArm=45.0,
            durationMs=1000.0,
            riseSpeed=40.0,
        )
    )
    assert res.label == "unknown"


def test_supabase_url_normalization_and_uuid_type() -> None:
    from sqlalchemy.dialects import postgresql, sqlite

    from app.db.models import UuidType
    from app.db.session import normalize_database_url

    assert normalize_database_url("").startswith("sqlite+aiosqlite:///")
    assert (
        normalize_database_url("postgres://u:p@host:5432/postgres")
        == "postgresql+psycopg://u:p@host:5432/postgres"
    )
    assert (
        normalize_database_url("postgresql://u:p@host:5432/postgres")
        == "postgresql+psycopg://u:p@host:5432/postgres"
    )
    assert (
        normalize_database_url("postgresql://u:my@pass#01%xy@host:5432/postgres")
        == "postgresql+psycopg://u:my%40pass%2301%25xy@host:5432/postgres"
    )
    assert (
        normalize_database_url("postgresql://u:already%40enc@host:5432/postgres")
        == "postgresql+psycopg://u:already%40enc@host:5432/postgres"
    )
    assert UuidType.compile(dialect=postgresql.dialect()) == "UUID"
    assert UuidType.compile(dialect=sqlite.dialect()) == "VARCHAR(64)"


@pytest.mark.asyncio
async def test_search_matches_legacy_rows_with_empty_search_text(
    app_instance, client: AsyncClient
) -> None:
    from datetime import UTC, datetime

    from app.db.models import SessionSummaryModel

    headers = make_auth_headers("legacy-search-user")
    async with app_instance.state.session_factory() as db:
        db.add(
            SessionSummaryModel(
                id="legacy-s1",
                user_id="legacy-search-user",
                started_at=datetime(2026, 12, 11, 10, 0, tzinfo=UTC),
                mode="stroke",
                exercise="side_raise",
                lang="en",
                reps=[],
                true_reps=4,
                blocked_reps=0,
                form_score=100,
                max_pain_free_angle=115,
                search_text="",
                kinematic_vector=[],
            )
        )
        await db.commit()

    by_human = await client.get("/api/v1/sessions/search?q=side%20lateral", headers=headers)
    assert by_human.status_code == 200
    assert by_human.json()["total"] == 1
    assert by_human.json()["items"][0]["id"] == "legacy-s1"

    by_mode = await client.get("/api/v1/sessions/search?q=stroke", headers=headers)
    assert by_mode.status_code == 200
    assert by_mode.json()["total"] == 1
