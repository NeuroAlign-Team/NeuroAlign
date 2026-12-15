import { NextResponse, type NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  const response = NextResponse.next();
  if (!response.headers.has("X-Request-Id")) {
    const reqId = request.headers.get("x-request-id") ?? crypto.randomUUID();
    response.headers.set("X-Request-Id", reqId);
  }
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|wasm/|models/|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|webp|woff2?)$).*)",
  ],
};
