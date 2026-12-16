import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetSession, mockUpsert, mockMaybeSingle } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockUpsert: vi.fn(),
  mockMaybeSingle: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabaseConfigured: true,
  supabase: {
    auth: {
      getSession: mockGetSession,
    },
    from: vi.fn(() => ({
      upsert: mockUpsert,
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: mockMaybeSingle,
        })),
      })),
    })),
  },
}));

import { ApiRequestError, BackendUnavailableError, apiClient } from "@/lib/apiClient";
import { saveSession } from "@/storage/history";
import { loadPatientProfile } from "@/storage/patient";
import type { RepEvent, SessionSummary } from "@/types";

const sampleRep: RepEvent = {
  t: 1700000002400,
  index: 1,
  valid: true,
  reasons: [],
  peakArm: 92,
  peakLean: 4,
  peakShrug: 0.03,
  minTorso: 0.85,
  durationMs: 2400,
  riseSpeed: 38,
};

const sampleSession: SessionSummary = {
  id: "sess-001",
  startedAt: 1700000000000,
  mode: "stroke",
  exercise: "front_raise",
  lang: "en",
  reps: [sampleRep],
  trueReps: 1,
  blockedReps: 0,
  formScore: 100,
  maxPainFreeAngle: 92,
};

describe("apiClient and FastAPI-first storage", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "jwt-token-123", user: { id: "user-1" } } },
      error: null,
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("sends bearer token and deserializes rep predictions from FastAPI", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ label: "clean", probs: { clean: 0.94, lean: 0.06 } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await apiClient.predictRep(sampleRep);
    expect(result.label).toBe("clean");
    expect(result.probs.clean).toBeCloseTo(0.94);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/ml/predict");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer jwt-token-123");
  });

  it("builds search query parameters cleanly", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ items: [sampleSession], total: 1, source: "pgvector_fts" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await apiClient.searchSessions({
      q: "shoulder",
      mode: "stroke",
      minFormScore: 80,
    });
    expect(res.total).toBe(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "/api/v1/sessions/search?q=shoulder&mode=stroke&min_form_score=80",
    );
  });

  it("throws BackendUnavailableError on network error or 503 and falls back in storage helpers", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response("Service Unavailable", { status: 503 }),
    ) as unknown as typeof fetch;

    await expect(apiClient.fetchHealth()).rejects.toBeInstanceOf(BackendUnavailableError);

    mockUpsert.mockResolvedValue({ error: null });
    await saveSession(sampleSession);
    expect(mockUpsert).toHaveBeenCalledTimes(1);

    mockMaybeSingle.mockResolvedValue({
      data: {
        condition_code: 1,
        side_code: 1,
        pain_today: 2,
        reach_band: 3,
        seated: true,
        therapist_restriction: false,
        clinician_cleared: false,
        red_flags: false,
        baseline_angle: 100,
        baseline_recorded_at: "2026-12-01T10:00:00.000Z",
      },
      error: null,
    });
    const profile = await loadPatientProfile();
    expect(profile?.condition).toBe("stroke");
    expect(profile?.side).toBe("right");
    expect(profile?.reach).toBe("shoulder");
  });

  it("treats non-JSON 500 dev proxy failure as BackendUnavailableError and falls back", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response("Internal Server Error", {
        status: 500,
        headers: { "Content-Type": "text/plain" },
      }),
    ) as unknown as typeof fetch;

    await expect(apiClient.fetchHealth()).rejects.toBeInstanceOf(BackendUnavailableError);

    mockUpsert.mockResolvedValue({ error: null });
    await saveSession(sampleSession);
    expect(mockUpsert).toHaveBeenCalledTimes(1);
  });

  it("propagates ApiRequestError (4xx) instead of silently falling back", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: "Invalid session payload" }), {
        status: 422,
        headers: { "Content-Type": "application/json" },
      }),
    ) as unknown as typeof fetch;

    await expect(saveSession(sampleSession)).rejects.toMatchObject({
      name: "ApiRequestError",
      status: 422,
      message: "Invalid session payload",
    } satisfies Partial<ApiRequestError>);
    expect(mockUpsert).not.toHaveBeenCalled();
  });
});
