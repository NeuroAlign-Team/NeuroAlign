import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase, supabaseConfigured } from "@/lib/supabase";
import { t, type Language } from "@/ui/i18n";

type AuthGateProps = {
  children: ReactNode;
  language: Language;
  onLanguageChange: (language: Language) => void;
};

export default function AuthGate({ children, language, onLanguageChange }: AuthGateProps) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!supabase) {
      setReady(true);
      return;
    }

    let active = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      setReady(true);
    });

    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!active) return;
      setUser(data.session?.user ?? null);
      setError(Boolean(sessionError));
      setReady(true);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  async function sendSignInLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setSending(true);
    setSent(false);
    setError(false);

    const { error: signInError } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: {
        emailRedirectTo: window.location.origin,
        shouldCreateUser: true,
      },
    });

    setSending(false);
    if (signInError) setError(true);
    else setSent(true);
  }

  async function signOut() {
    if (!supabase) return;
    const { error: signOutError } = await supabase.auth.signOut();
    setError(Boolean(signOutError));
  }

  if (!ready) {
    return <main className="grid min-h-screen place-items-center bg-[#0b0d0e] p-6 text-[#f4f7f6]">{t(language, "loadingAccount")}</main>;
  }

  if (!supabaseConfigured || !supabase) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#0b0d0e] p-6 text-[#f4f7f6]">
        <section className="w-full max-w-md rounded-3xl border border-white/10 bg-[#131718] p-7 shadow-2xl" aria-labelledby="auth-title">
          <h1 className="m-0 text-2xl font-extrabold" id="auth-title">{t(language, "serviceNotReady")}</h1>
          <p className="mb-0 mt-3 leading-relaxed text-[#a3a3ab]">Add the Supabase project URL and public key to the local environment file, then restart the website.</p>
        </section>
      </main>
    );
  }

  if (user) {
    return (
      <>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#101314] px-4 py-2 text-sm text-[#c8d5d3] sm:px-8">
          <span className="min-w-0 truncate">{t(language, "accountEmail")}: <strong>{user.email}</strong></span>
          <button className="rounded-full border border-white/15 px-4 py-2 font-bold transition hover:bg-white/[.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34e0c9]" type="button" onClick={() => void signOut()}>
            {t(language, "signOut")}
          </button>
        </div>
        {children}
      </>
    );
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[#0b0d0e] p-5 text-[#f4f7f6] sm:p-8">
      <section className="w-full max-w-md rounded-3xl border border-white/10 bg-[#131718] p-6 shadow-2xl sm:p-8" aria-labelledby="auth-title">
        <div className="mb-7 flex items-center justify-between">
          <span className="text-sm font-extrabold tracking-[.18em] text-[#9df3e8]">NEUROALIGN</span>
          <div className="flex gap-1 rounded-full border border-white/10 bg-black/20 p-1" aria-label="Language">
            <button className="rounded-full px-3 py-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34e0c9]" type="button" aria-pressed={language === "en"} onClick={() => onLanguageChange("en")}>EN</button>
            <button className="rounded-full px-3 py-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34e0c9]" type="button" aria-pressed={language === "ta"} onClick={() => onLanguageChange("ta")}>தமிழ்</button>
          </div>
        </div>
        <h1 className="m-0 text-2xl font-extrabold tracking-tight sm:text-3xl" id="auth-title">{t(language, "signInTitle")}</h1>
        <p className="mb-0 mt-3 leading-relaxed text-[#a3a3ab]">{t(language, "signInLead")}</p>
        <form className="mt-7 grid gap-4" onSubmit={(event) => void sendSignInLink(event)}>
          <label className="grid gap-2 text-sm font-bold" htmlFor="sign-in-email">{t(language, "emailLabel")}
            <input
              id="sign-in-email"
              className="min-h-14 rounded-2xl border border-white/15 bg-[#0b0d0e] px-4 text-base text-white outline-none transition placeholder:text-[#74747d] focus:border-[#34e0c9] focus:ring-2 focus:ring-[#34e0c9]/30"
              autoComplete="email"
              type="email"
              inputMode="email"
              placeholder="name@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <button className="min-h-14 rounded-2xl bg-[#34e0c9] px-5 font-extrabold text-[#071110] transition hover:bg-[#6cf0dd] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#131718] disabled:cursor-wait disabled:opacity-60" disabled={sending} type="submit">
            {sending ? t(language, "loadingAccount") : t(language, "sendSignInLink")}
          </button>
        </form>
        {sent && <p className="mb-0 mt-5 rounded-2xl border border-[#34e0c9]/30 bg-[#34e0c9]/10 p-4 text-sm leading-relaxed text-[#b9fff5]" role="status">{t(language, "signInLinkSent")}</p>}
        {error && <p className="mb-0 mt-5 rounded-2xl border border-[#f06d73]/30 bg-[#f06d73]/10 p-4 text-sm leading-relaxed text-[#ffc4c4]" role="alert">{t(language, "signInError")}</p>}
      </section>
    </main>
  );
}
