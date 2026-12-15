"use client";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body style={{ backgroundColor: "#0B1726", color: "#FFFEF2", fontFamily: "system-ui, sans-serif" }}>
        <main className="auth-page">
          <section className="auth-standalone" aria-labelledby="global-error-title">
            <h1 id="global-error-title">NeuroAlign encountered an error</h1>
            <p className="mb-6 mt-3 leading-relaxed text-[#bac4cc]">
              Please reload the application to restore your session cleanly.
            </p>
            <div className="button-row">
              <button className="primary-button" type="button" onClick={() => reset()}>
                Try again
              </button>
            </div>
          </section>
        </main>
      </body>
    </html>
  );
}
