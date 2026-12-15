"""Unit and API integration tests for NeuroAlign FastAPI backend."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from httpx import AsyncClient
from starlette.websockets import WebSocketDisconnect

from app.schemas.patient import PatientProfilePayload, SessionCheckinResponse
from app.schemas.session import SessionSummaryPayload
from app.services.plan_service import make_patient_plan
from app.worker import process_report_job
from tests.conftest import make_auth_headers


def _sample_profile(**overrides) -> dict:
    base = {
        "condition": "stroke",
        "side": "left",
        "painToday": 2,
        "reach": "shoulder",
        "seated": True,
        "therapistRestriction": False,
        "clinicianCleared": False,
        "redFlags": False,
        "consent": True,
        "baselineAngle": 80,
        "baselineRecordedAt": 1734200000000,
    }
    base.update(overrides)
    return base


def _sample_session(session_id: str = "sess-1", **overrides) -> dict:
    base = {
        "id": session_id,
        "startedAt": 1734200000000,
        "mode": "stroke",
        "exercise": "front_raise",
        "lang": "en",
        "reps": [
            {
                "index": 1,
                "t": 1200,
                "valid": True,
                "reasons": [],
                "peakArm": 82,
                "peakLean": 2.5,
                "peakShrug": 3.0,
                "minTorso": 0.98,
                "durationMs": 2100,
                "riseSpeed": 42,
                "mlLabel": "clean",
            },
            {
                "index": 2,
                "t": 3600,
                "valid": False,
                "reasons": ["lean"],
                "peakArm": 76,
                "peakLean": 14.0,
                "peakShrug": 2.0,
                "minTorso": 0.94,
                "durationMs": 1900,
                "riseSpeed": 40,
                "mlLabel": "lean",
            },
        ],
        "trueReps": 1,
        "blockedReps": 1,
        "formScore": 50,
        "maxPainFreeAngle": 82,
    }
    base.update(overrides)
    return base


@pytest.mark.asyncio
async def test_health_endpoint_reports_ready_components(client: AsyncClient) -> None:
    resp = await client.get("/api/v1/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["database"] == "ok"
    assert body["cacheBackend"] == "redis"
    assert body["cacheConnected"] is True
    assert body["mlReady"] is True


@pytest.mark.asyncio
async def test_auth_rejects_missing_and_expired_tokens(client: AsyncClient) -> None:
    unauth = await client.get("/api/v1/patient/profile")
    assert unauth.status_code == 401

    expired = await client.get(
        "/api/v1/patient/profile",
        headers=make_auth_headers("user-a", expired=True),
    )
    assert expired.status_code == 401


@pytest.mark.asyncio
async def test_patient_profile_and_cache_isolation(client: AsyncClient) -> None:
    headers_a = make_auth_headers("user-a")
    headers_b = make_auth_headers("user-b")

    empty = await client.get("/api/v1/patient/profile", headers=headers_a)
    assert empty.status_code == 200
    assert empty.json() is None

    saved = await client.put(
        "/api/v1/patient/profile",
        headers=headers_a,
        json=_sample_profile(),
    )
    assert saved.status_code == 200
    assert saved.json()["userId"] == "user-a"
    assert saved.json()["baselineAngle"] == 80

    # Second read served cleanly from Redis cache; user-b stays isolated.
    cached = await client.get("/api/v1/patient/profile", headers=headers_a)
    assert cached.status_code == 200
    assert cached.json()["condition"] == "stroke"

    other = await client.get("/api/v1/patient/profile", headers=headers_b)
    assert other.status_code == 200
    assert other.json() is None


@pytest.mark.asyncio
async def test_sessions_checkins_and_search(client: AsyncClient) -> None:
    headers = make_auth_headers("user-1")
    other_headers = make_auth_headers("user-2")

    s1 = _sample_session("sess-clean", formScore=95, trueReps=5, blockedReps=0, reps=[
        {
            "index": 1, "t": 1000, "valid": True, "reasons": [],
            "peakArm": 85, "peakLean": 2, "peakShrug": 2, "minTorso": 0.99,
            "durationMs": 2000, "riseSpeed": 43, "mlLabel": "clean",
        }
    ])
    s2 = _sample_session("sess-lean", startedAt=1734205000000)

    r1 = await client.post("/api/v1/sessions", headers=headers, json=s1)
    assert r1.status_code == 201
    r2 = await client.post("/api/v1/sessions", headers=headers, json=s2)
    assert r2.status_code == 201

    # Cross-user overwrite is blocked.
    forbidden = await client.post("/api/v1/sessions", headers=other_headers, json=s1)
    assert forbidden.status_code == 403

    # Missing session check-in returns 404.
    bad_checkin = await client.post(
        "/api/v1/patient/checkins",
        headers=headers,
        json={
            "sessionId": "does-not-exist",
            "side": "left",
            "seated": True,
            "painAfter": 2,
            "difficulty": 1,
        },
    )
    assert bad_checkin.status_code == 404

    ok_checkin = await client.post(
        "/api/v1/patient/checkins",
        headers=headers,
        json={
            "sessionId": "sess-clean",
            "side": "left",
            "seated": True,
            "painAfter": 2,
            "difficulty": 1,
        },
    )
    assert ok_checkin.status_code == 201

    # Search by reason and kinematic similarity.
    search_lean = await client.get(
        "/api/v1/sessions/search",
        headers=headers,
        params={"reason": "lean", "q": "stroke"},
    )
    assert search_lean.status_code == 200
    assert search_lean.json()["total"] == 1
    assert search_lean.json()["items"][0]["id"] == "sess-lean"

    similar = await client.get(
        "/api/v1/sessions/search",
        headers=headers,
        params={"similar_to": "sess-clean"},
    )
    assert similar.status_code == 200
    assert similar.json()["source"] == "pgvector-fts"
    assert [item["id"] for item in similar.json()["items"]] == ["sess-lean"]


@pytest.mark.asyncio
async def test_adaptive_plan_endpoint_and_progression(client: AsyncClient) -> None:
    headers = make_auth_headers("plan-user")
    await client.put("/api/v1/patient/profile", headers=headers, json=_sample_profile())

    assess = await client.post(
        "/api/v1/plans/adaptive",
        headers=headers,
        json={"measuredReach": 0, "mode": "stroke", "exercise": "front_raise"},
    )
    assert assess.status_code == 200
    assert assess.json()["status"] == "assessment"

    ready = await client.post(
        "/api/v1/plans/adaptive",
        headers=headers,
        json={"measuredReach": 80, "mode": "stroke", "exercise": "front_raise"},
    )
    assert ready.status_code == 200
    assert ready.json()["status"] == "ready"
    assert ready.json()["level"] == 2

    # Direct unit test on 3 clean sessions progressing target angle & reps.
    profile = PatientProfilePayload.model_validate(_sample_profile(painToday=1))
    history = [
        SessionSummaryPayload.model_validate(
            _sample_session(
                f"s-{i}",
                startedAt=1000 + i,
                formScore=90,
                trueReps=8,
                blockedReps=0,
            )
        )
        for i in range(3)
    ]

    checkins = [
        SessionCheckinResponse(
            sessionId=f"s-{i}",
            side="left",
            seated=True,
            painAfter=1,
            difficulty=1,
            createdAt=2000 + i,
        )
        for i in range(3)
    ]
    progressed = make_patient_plan(profile, 80, "stroke", "front_raise", history, checkins)
    assert progressed is not None
    assert progressed.adjustment == "progress"
    assert progressed.target_angle == 65
    assert progressed.reps == 9


@pytest.mark.asyncio
async def test_ml_prediction_and_batch(client: AsyncClient) -> None:
    headers = make_auth_headers("ml-user")
    rep_payload = {
        "peakLean": 2.0,
        "peakShrug": 3.0,
        "minTorso": 0.98,
        "peakArm": 80.0,
        "durationMs": 2200.0,
        "riseSpeed": 40.0,
    }
    resp = await client.post("/api/v1/ml/predict", headers=headers, json=rep_payload)
    assert resp.status_code == 200
    data = resp.json()
    assert data["label"] in {"clean", "lean", "shrug", "combined"}
    assert sum(data["probs"].values()) == pytest.approx(1.0, abs=1e-5)

    batch = await client.post(
        "/api/v1/ml/predict/batch",
        headers=headers,
        json={"reps": [rep_payload]},
    )
    assert batch.status_code == 200
    assert len(batch.json()["predictions"]) == 1


@pytest.mark.asyncio
async def test_sync_and_async_pdf_reports_and_sse(app_instance, client: AsyncClient) -> None:
    headers = make_auth_headers("pdf-user")
    session_payload = _sample_session("sess-pdf")

    sync_resp = await client.post(
        "/api/v1/reports/session",
        headers=headers,
        json={"summary": session_payload, "side": "left"},
    )
    assert sync_resp.status_code == 200
    assert sync_resp.headers["content-type"] == "application/pdf"
    assert sync_resp.content.startswith(b"%PDF-")

    progress_resp = await client.post(
        "/api/v1/reports/progress",
        headers=headers,
        json={
            "profile": _sample_profile(),
            "entries": [
                {
                    "session": session_payload,
                    "checkin": {
                        "sessionId": "sess-pdf",
                        "side": "left",
                        "seated": True,
                        "painAfter": 2,
                        "difficulty": 2,
                    },
                }
            ],
            "trend": "steady",
        },
    )
    assert progress_resp.status_code == 200
    assert progress_resp.content.startswith(b"%PDF-")

    job_create = await client.post(
        "/api/v1/reports/jobs",
        headers=headers,
        json={"kind": "session", "sessionReport": {"summary": session_payload, "side": "left"}},
    )
    assert job_create.status_code == 202
    job_id = job_create.json()["jobId"]

    await process_report_job(
        job_id,
        app_instance.state.session_factory,
        app_instance.state.settings,
        app_instance.state.stream_broker,
    )

    job_status = await client.get(f"/api/v1/reports/jobs/{job_id}", headers=headers)
    assert job_status.status_code == 200
    assert job_status.json()["status"] == "completed"

    download = await client.get(f"/api/v1/reports/jobs/{job_id}/download", headers=headers)
    assert download.status_code == 200
    assert download.content.startswith(b"%PDF-")

    sse = await client.get(f"/api/v1/events/jobs/{job_id}", headers=headers)
    assert sse.status_code == 200
    assert '"status": "completed"' in sse.text


@pytest.mark.asyncio
async def test_rate_limiter_enforces_429(app_instance, client: AsyncClient) -> None:
    app_instance.state.settings.rate_limit_rpm = 2
    headers = make_auth_headers("limited-user")
    assert (await client.get("/api/v1/sessions", headers=headers)).status_code == 200
    assert (await client.get("/api/v1/sessions", headers=headers)).status_code == 200
    limited = await client.get("/api/v1/sessions", headers=headers)
    assert limited.status_code == 429
    assert "Retry-After" in limited.headers


def test_websocket_telemetry_requires_auth_and_broadcasts(app_instance) -> None:
    token = make_auth_headers("ws-user")["Authorization"].split(" ", 1)[1]
    with TestClient(app_instance) as sync_client:
        with (
            pytest.raises(WebSocketDisconnect),
            sync_client.websocket_connect("/api/v1/ws/telemetry/sess-1"),
        ):
            pass

        with sync_client.websocket_connect(
            f"/api/v1/ws/telemetry/sess-1?token={token}"
        ) as ws:
            ws.send_json({"armAngle": 62, "light": "green"})
            received = ws.receive_json()
            assert received["type"] == "telemetry"
            assert received["payload"]["armAngle"] == 62
