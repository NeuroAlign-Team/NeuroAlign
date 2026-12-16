import type { Exercise, Mode, RepEvent, SessionSummary, Side } from "@/types";
import type { PatientProfile, SessionCheckin } from "@/storage/patient";
import type { PatientPlan } from "@/ui/patientPlan";
import { supabase } from "./supabase";

const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
const DEFAULT_TIMEOUT_MS = 8_000;
const PDF_TIMEOUT_MS = 25_000;

export class BackendUnavailableError extends Error {
  constructor(message = "FastAPI backend is currently unreachable.") {
    super(message);
    this.name = "BackendUnavailableError";
  }
}

export class ApiRequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
  }
}

function buildUrl(path: string): string {
  return `${API_BASE}${path}`;
}

async function getAccessToken(): Promise<string | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) return null;
  return data.session?.access_token ?? null;
}

async function requestRaw(
  path: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
  const token = await getAccessToken();
  const headers = new Headers(init.headers);
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const controller = new AbortController();
  const externalSignal = init.signal;
  const forwardAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener("abort", forwardAbort, { once: true });
  }
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(buildUrl(path), {
      ...init,
      headers,
      signal: controller.signal,
    });
  } catch (error) {
    throw new BackendUnavailableError(
      controller.signal.aborted
        ? "Request timed out reaching FastAPI backend"
        : error instanceof Error
          ? error.message
          : "Network error reaching FastAPI backend",
    );
  } finally {
    globalThis.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", forwardAbort);
    }
  }

  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";

  if (
    [502, 503, 504].includes(response.status) ||
    (response.status >= 500 && !contentType.includes("application/json"))
  ) {
    throw new BackendUnavailableError(`Backend unavailable (${response.status})`);
  }

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const parsed = (await response.json()) as { detail?: string };
      if (typeof parsed?.detail === "string") message = parsed.detail;
    } catch {
      // Ignore non-JSON error body.
    }
    throw new ApiRequestError(response.status, message);
  }

  return response;
}

async function requestJson<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<T> {
  const response = await requestRaw(path, init, timeoutMs);
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (contentType && !contentType.includes("application/json")) {
    throw new BackendUnavailableError(`Unexpected non-JSON response (${contentType})`);
  }
  try {
    return (await response.json()) as T;
  } catch {
    throw new BackendUnavailableError("Malformed JSON response from backend");
  }
}

export interface SessionSearchResult {
  items: SessionSummary[];
  total: number;
  source: string;
}

export interface RepPredictionResult {
  label: string;
  probs: Record<string, number>;
}

export const apiClient = {
  async fetchHealth(): Promise<{
    status: string;
    database: string;
    cacheBackend: string;
    cacheConnected: boolean;
    mlReady: boolean;
  }> {
    return requestJson("/api/v1/health");
  },

  async fetchProfile(): Promise<PatientProfile | null> {
    return requestJson<PatientProfile | null>("/api/v1/patient/profile");
  },

  async saveProfile(profile: PatientProfile): Promise<PatientProfile> {
    return requestJson<PatientProfile>("/api/v1/patient/profile", {
      method: "PUT",
      body: JSON.stringify(profile),
    });
  },

  async fetchCheckins(): Promise<SessionCheckin[]> {
    return requestJson<SessionCheckin[]>("/api/v1/patient/checkins");
  },

  async saveCheckin(checkin: Omit<SessionCheckin, "createdAt">): Promise<SessionCheckin> {
    return requestJson<SessionCheckin>("/api/v1/patient/checkins", {
      method: "POST",
      body: JSON.stringify(checkin),
    });
  },

  async fetchSessions(): Promise<SessionSummary[]> {
    return requestJson<SessionSummary[]>("/api/v1/sessions");
  },

  async saveSession(session: SessionSummary): Promise<SessionSummary> {
    return requestJson<SessionSummary>("/api/v1/sessions", {
      method: "POST",
      body: JSON.stringify(session),
    });
  },

  async searchSessions(params: {
    q?: string;
    mode?: Mode;
    exercise?: Exercise;
    reason?: string;
    minFormScore?: number;
    similarTo?: string;
  }): Promise<SessionSearchResult> {
    const query = new URLSearchParams();
    if (params.q) query.set("q", params.q);
    if (params.mode) query.set("mode", params.mode);
    if (params.exercise) query.set("exercise", params.exercise);
    if (params.reason) query.set("reason", params.reason);
    if (params.minFormScore !== undefined) query.set("min_form_score", String(params.minFormScore));
    if (params.similarTo) query.set("similar_to", params.similarTo);
    const qs = query.toString();
    return requestJson<SessionSearchResult>(`/api/v1/sessions/search${qs ? `?${qs}` : ""}`);
  },

  async fetchAdaptivePlan(input: {
    profile: PatientProfile;
    measuredReach: number;
    mode: Mode;
    exercise: Exercise;
  }): Promise<PatientPlan | null> {
    return requestJson<PatientPlan | null>("/api/v1/plans/adaptive", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async predictRep(rep: RepEvent): Promise<RepPredictionResult> {
    return requestJson<RepPredictionResult>("/api/v1/ml/predict", {
      method: "POST",
      body: JSON.stringify({
        peakLean: rep.peakLean,
        peakShrug: rep.peakShrug,
        minTorso: rep.minTorso,
        peakArm: rep.peakArm,
        durationMs: rep.durationMs,
        riseSpeed: rep.riseSpeed,
      }),
    });
  },

  async generateSessionReportPdf(input: {
    summary: SessionSummary;
    modeName?: string;
    exerciseName?: string;
    side?: Side;
    leanHistory?: number[];
  }): Promise<Blob> {
    const response = await requestRaw(
      "/api/v1/reports/session",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
      PDF_TIMEOUT_MS,
    );
    return response.blob();
  },

  async generateProgressReportPdf(input: {
    profile: PatientProfile;
    entries: Array<{ session: SessionSummary; checkin: SessionCheckin }>;
    plan: PatientPlan | null;
    trend: "improving" | "declining" | "steady" | "insufficient";
  }): Promise<Blob> {
    const response = await requestRaw(
      "/api/v1/reports/progress",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
      PDF_TIMEOUT_MS,
    );
    return response.blob();
  },
};
