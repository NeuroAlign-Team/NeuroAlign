"use client";

import { useEffect } from "react";

function clearCorruptedLocalCaches() {
  if (typeof window === "undefined") return;
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key?.startsWith("neuroalign.")) {
        toRemove.push(key);
      }
    }
    toRemove.forEach((key) => window.localStorage.removeItem(key));
  } catch {
    // Ignore storage access errors.
  }
}

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("NeuroAlign recovered from an unexpected UI error", error);
  }, [error]);

  return (
    <main className="auth-page" lang="en">
      <section className="auth-standalone" aria-labelledby="error-title">
        <h1 id="error-title">Something went wrong</h1>
        <p className="mb-6 mt-3 leading-relaxed text-[#bac4cc]">
          NeuroAlign ran into an unexpected display error. Your saved account data remains safe.
        </p>
        <div className="button-row">
          <button
            className="primary-button"
            type="button"
            onClick={() => {
              clearCorruptedLocalCaches();
              reset();
            }}
          >
            Try again
          </button>
          <button
            className="quiet-button"
            type="button"
            onClick={() => {
              clearCorruptedLocalCaches();
              window.location.reload();
            }}
          >
            Reload page
          </button>
        </div>
      </section>
    </main>
  );
}
