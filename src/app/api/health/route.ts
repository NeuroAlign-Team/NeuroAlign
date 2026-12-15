import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const backendUrl = (process.env.BACKEND_INTERNAL_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
  let backend: Record<string, unknown> = { status: "unavailable" };

  try {
    const response = await fetch(`${backendUrl}/api/v1/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    if (response.ok) {
      backend = (await response.json()) as Record<string, unknown>;
    } else {
      backend = { status: "degraded", httpStatus: response.status };
    }
  } catch {
    backend = { status: "unavailable" };
  }

  return NextResponse.json({
    status: "ok",
    frontend: "nextjs",
    backend,
    timestamp: new Date().toISOString(),
  });
}
