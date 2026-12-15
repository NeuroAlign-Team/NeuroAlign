import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const backendInternalUrl = (
  process.env.BACKEND_INTERNAL_URL?.trim() || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

export default function nextConfig(phase: string): NextConfig {
  const isDev = phase === PHASE_DEVELOPMENT_SERVER;
  return {
    ...(isDev ? {} : { output: "export" as const }),
    images: {
      unoptimized: true,
    },
    ...(isDev
      ? {
          async rewrites() {
            return [
              {
                source: "/api/v1/:path*",
                destination: `${backendInternalUrl}/api/v1/:path*`,
              },
            ];
          },
        }
      : {}),
  };
}
