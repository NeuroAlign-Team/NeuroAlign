import Link from "next/link";

export default function NotFound() {
  return (
    <main className="auth-page" lang="en">
      <section className="auth-standalone" aria-labelledby="not-found-title">
        <h1 id="not-found-title">Page not found</h1>
        <p className="mb-6 mt-3 leading-relaxed text-[#bac4cc]">
          The requested page does not exist. Return to the NeuroAlign home screen.
        </p>
        <Link className="primary-button" href="/">
          Return home
        </Link>
      </section>
    </main>
  );
}
