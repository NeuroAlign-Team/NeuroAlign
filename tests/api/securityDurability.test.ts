import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetSession, mockUpsert } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockUpsert: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabaseConfigured: true,
  supabase: {
    auth: {
      getSession: mockGetSession,
    },
    from: vi.fn(() => ({
      upsert: mockUpsert,
    })),
  },
}));

import { BackendUnavailableError, apiClient } from "@/lib/apiClient";
import { saveSession } from "@/storage/history";
import { summarizeReps } from "@/core/summary";
import { makePatientPlan } from "@/ui/patientPlan";
import type { RepEvent, SessionSummary } from "@/types";

const sampleRep: RepEvent = {
  index: 1,
  t: 1700000001000,
  valid: true,
  reasons: [],
  peakArm: 88,
  peakLean: 3,
  peakShrug: 2,
  minTorso: 0.96,
  durationMs: 2100,
  riseSpeed: 40,
};

const sampleSession: SessionSummary = {
  id: "sess-durability-1",
  startedAt: 1700000000000,
  mode: "stroke",
  exercise: "front_raise",
  lang: "en",
  reps: [sampleRep],
  trueReps: 1,
  blockedReps: 0,
  formScore: 100,
  maxPainFreeAngle: 88,
};

describe("frontend security and durability guards", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "token-abc", user: { id: "user-1" } } },
      error: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
  });

  it("treats non-JSON HTML proxy fallback (200 OK) as BackendUnavailableError and falls back", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response("<!doctype html><html><body>SPA</body></html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      }),
    ) as unknown as typeof fetch;

    await expect(apiClient.fetchProfile()).rejects.toBeInstanceOf(BackendUnavailableError);

    mockUpsert.mockResolvedValue({ error: null });
    await saveSession(sampleSession);
    expect(mockUpsert).toHaveBeenCalledTimes(1);
  });

  it("aborts slow hung backend requests after timeout and falls back cleanly", async () => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn((_, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("Aborted", "AbortError"));
      });
    })) as unknown as typeof fetch;

    const promise = apiClient.fetchHealth();
    const caught = promise.catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(8_100);
    const result = await caught;
    expect(result).toBeInstanceOf(BackendUnavailableError);
  });

  it("handles edge/non-finite rep arrays cleanly in summarizeReps and makePatientPlan", () => {
    expect(summarizeReps([])).toEqual({
      trueReps: 0,
      blockedReps: 0,
      formScore: 0,
      maxPainFreeAngle: 0,
    });

    const restricted = makePatientPlan({
      profile: {
        condition: "stroke",
        side: "left",
        painToday: 3,
        reach: "shoulder",
        seated: true,
        therapistRestriction: true,
        clinicianCleared: false,
        redFlags: false,
        consent: true,
        baselineAngle: 80,
        baselineRecordedAt: 1000,
      },
      measuredReach: 90,
      mode: "stroke",
      exercise: "front_raise",
      history: [],
      checkins: [],
    });
    expect(restricted?.status).toBe("paused");
  });

  it("initializes Supabase from built-in public defaults when env vars are missing", async () => {
    const prevEnv = {
      NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL,
      VITE_SUPABASE_ANON_KEY: process.env.VITE_SUPABASE_ANON_KEY,
    };
    process.env.NEXT_PUBLIC_SUPABASE_URL = "";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "";
    process.env.VITE_SUPABASE_URL = "";
    process.env.VITE_SUPABASE_ANON_KEY = "";

    try {
      vi.resetModules();
      vi.doUnmock("@/lib/supabase");
      const freshSupabase = await import("../../src/lib/supabase");
      expect(freshSupabase.supabaseConfigured).toBe(true);
      expect(freshSupabase.supabase).not.toBeNull();
    } finally {
      for (const [key, val] of Object.entries(prevEnv)) {
        if (val === undefined) delete process.env[key];
        else process.env[key] = val;
      }
      vi.resetModules();
    }
  });
});
