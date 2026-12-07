import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase, supabaseConfigured } from "@/lib/supabase";
import { t, type Language } from "@/ui/i18n";

type AuthGateProps = {
  children: ReactNode;
  language: Language;
  onLanguageChange: (language: Language) => void;
};

const AccountActionsContext = createContext<{ signOut: () => void } | null>(null);

export function useAccountActions() {
  const actions = useContext(AccountActionsContext);
  if (!actions) throw new Error("Account actions are only available inside AuthGate.");
  return actions;
}

type AuthMode = "sign-in" | "sign-up";
type Notice = "signUpNeedsAction" | "resetEmailSent" | "passwordUpdated";
type AuthFailure = "wrongCredentials" | "emailNotConfirmed" | "emailAlreadyUsed" | "weakPassword" | "connectionProblem" | "emailDeliveryRestricted" | "emailRateLimited" | "accountProblem" | "emailRequired";

function getAuthFailure(error: unknown, mode: AuthMode): AuthFailure {
  const details = error as { code?: string; message?: string } | null;
  const code = details?.code?.toLowerCase() ?? "";
  const message = details?.message?.toLowerCase() ?? "";
  if (["invalid_credentials", "invalid_login_credentials"].includes(code)) return "wrongCredentials";
  if (code === "email_not_confirmed") return "emailNotConfirmed";
  if (["email_exists", "user_already_exists"].includes(code)) return "emailAlreadyUsed";
  if (code === "weak_password" || message.includes("password should be at least")) return "weakPassword";
  if (code === "email_address_not_authorized" || message.includes("email address not authorized")) return "emailDeliveryRestricted";
  if (code === "over_email_send_rate_limit" || message.includes("email rate limit exceeded")) return "emailRateLimited";
  if (message.includes("fetch failed") || message.includes("network") || message.includes("failed to fetch")) return "connectionProblem";
  return mode === "sign-in" ? "wrongCredentials" : "accountProblem";
}

export default function AuthGate({ children, language, onLanguageChange }: AuthGateProps) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [mode, setMode] = useState<AuthMode>("sign-in");
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [sending, setSending] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [error, setError] = useState<AuthFailure | null>(null);

  useEffect(() => {
    if (!supabase) {
      setReady(true);
      return;
    }

    let active = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") {
        setRecoveryMode(true);
        setUser(null);
      } else {
        setUser(session?.user ?? null);
      }
      setReady(true);
    });

    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!active) return;
      setUser(data.session?.user ?? null);
      setError(sessionError ? "connectionProblem" : null);
      setReady(true);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  async function submitCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setSending(true);
    setNotice(null);
    setError(null);
    try {
      if (mode === "sign-up") {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo: window.location.origin },
        });
        if (signUpError) setError(getAuthFailure(signUpError, mode));
        else if (data.session) setUser(data.user);
        else setNotice("signUpNeedsAction");
        return;
      }

      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (signInError) setError(getAuthFailure(signInError, mode));
      else setUser(data.user);
    } catch (requestError) {
      setError(getAuthFailure(requestError, mode));
    } finally {
      setSending(false);
    }
  }

  async function sendPasswordReset() {
    if (!supabase || !email.trim()) {
      setError("emailRequired");
      return;
    }
    setSending(true);
    setNotice(null);
    setError(null);
    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: window.location.origin,
      });
      if (resetError) setError(getAuthFailure(resetError, "sign-in"));
      else setNotice("resetEmailSent");
    } catch (requestError) {
      setError(getAuthFailure(requestError, "sign-in"));
    } finally {
      setSending(false);
    }
  }

  async function updatePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setSending(true);
    setError(null);
    try {
      const { data, error: updateError } = await supabase.auth.updateUser({ password: newPassword });
      if (updateError) setError(getAuthFailure(updateError, "sign-up"));
      else {
        setRecoveryMode(false);
        setUser(data.user);
        setNotice("passwordUpdated");
      }
    } catch (requestError) {
      setError(getAuthFailure(requestError, "sign-up"));
    } finally {
      setSending(false);
    }
  }

  async function signOut() {
    if (!supabase) return;
    const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
    setError(signOutError ? "accountProblem" : null);
  }

  if (!ready) {
    return <main className="grid min-h-screen place-items-center bg-[#071321] p-6 text-[#FFFEF2]">{t(language, "loadingAccount")}</main>;
  }

  if (!supabaseConfigured || !supabase) {
    return (
      <main className="auth-page">
        <section className="auth-standalone" aria-labelledby="auth-title">
          <div className="auth-brand mb-8"><span className="auth-brand-mark"><img src="/neuroalign-mark-ivory.png" alt="" /></span><span>NeuroAlign</span></div>
          <h1 className="m-0 max-w-full break-words text-2xl font-extrabold leading-tight" id="auth-title">{t(language, "serviceNotReady")}</h1>
          <p className="mb-0 mt-3 leading-relaxed text-[#bac4cc]">Add the Supabase project URL and public key to the local environment file, then restart the website.</p>
        </section>
      </main>
    );
  }

  if (recoveryMode) {
    return (
      <main className="auth-page">
        <section className="auth-standalone" aria-labelledby="auth-title">
          <div className="auth-brand mb-8"><span className="auth-brand-mark"><img src="/neuroalign-mark-ivory.png" alt="" /></span><span>NeuroAlign</span></div>
          <h1 id="auth-title">{t(language, "newPassword")}</h1>
          <form className="auth-form" onSubmit={(event) => void updatePassword(event)}>
            <label className="auth-field" htmlFor="new-password">{t(language, "newPassword")}
              <input
                id="new-password"
                className="auth-input"
                autoComplete="new-password"
                type="password"
                minLength={8}
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                required
              />
            </label>
            <button className="auth-submit" disabled={sending} type="submit">{t(language, "savePassword")}</button>
          </form>
          {error && <p className="auth-message" data-kind="error" role="alert">{t(language, error)}</p>}
        </section>
      </main>
    );
  }

  if (user) {
    return (
      <AccountActionsContext.Provider value={{ signOut: () => void signOut() }}>
        {children}
      </AccountActionsContext.Provider>
    );
  }

  const noticeCopy = notice ? t(language, notice) : null;

  return (
    <main className="auth-page">
      <section className="auth-layout" aria-labelledby="auth-title">
        <div className="auth-main">
          <header className="auth-topbar">
            <div className="auth-brand"><span className="auth-brand-mark"><img src="/neuroalign-mark-ivory.png" alt="" /></span><span>NeuroAlign</span></div>
            <div className="auth-language" aria-label="Language">
              <button type="button" aria-pressed={language === "en"} onClick={() => onLanguageChange("en")}>EN</button>
              <button type="button" aria-pressed={language === "ta"} onClick={() => onLanguageChange("ta")}>தமிழ்</button>
            </div>
          </header>
          <div className="auth-form-area">
            <p className="auth-kicker">{t(language, "homeTag")}</p>
            <h1 className="auth-heading" id="auth-title">{t(language, mode === "sign-up" ? "createAccountTitle" : "signInTitle")}</h1>
            <p className="auth-description">{t(language, mode === "sign-up" ? "createAccountLead" : "signInLead")}</p>
            <form className="auth-form" onSubmit={(event) => void submitCredentials(event)}>
          <label className="auth-field" htmlFor="sign-in-email">{t(language, "emailLabel")}
            <input
              id="sign-in-email"
              className="auth-input"
              autoComplete="email"
              type="email"
              inputMode="email"
              placeholder="name@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <label className="auth-field" htmlFor="sign-in-password">
            <span>{t(language, "passwordLabel")}</span>
            <div className="auth-password">
              <input
                id="sign-in-password"
                className="auth-input"
                autoComplete={mode === "sign-up" ? "new-password" : "current-password"}
                type={showPassword ? "text" : "password"}
                minLength={8}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
              <button type="button" aria-pressed={showPassword} onClick={() => setShowPassword((value) => !value)}>
                {t(language, showPassword ? "hidePassword" : "showPassword")}
              </button>
            </div>
          </label>
          <button className="auth-submit" disabled={sending} type="submit">
            {sending ? t(language, "loadingAccount") : t(language, mode === "sign-up" ? "createAccount" : "signInAction")}
          </button>
            </form>
            <div className="auth-links">
          <button className="auth-link" type="button" onClick={() => { setMode(mode === "sign-in" ? "sign-up" : "sign-in"); setNotice(null); setError(null); }}>
            {t(language, mode === "sign-in" ? "needAccount" : "existingAccount")}
          </button>
          {mode === "sign-in" && <button className="auth-link" type="button" onClick={() => void sendPasswordReset()}>{t(language, "forgotPassword")}</button>}
            </div>
            <p className="auth-stay-signed">{t(language, "staySignedIn")}</p>
            {noticeCopy && <p className="auth-message" role="status">{noticeCopy}</p>}
            {error && <p className="auth-message" data-kind="error" role="alert">{t(language, error)}</p>}
          </div>
        </div>
        <aside className="auth-story" aria-label={t(language, "authArtTitle")}>
          <span className="auth-story-label">{t(language, "trainingAid")}</span>
          <div className="auth-story-art" aria-hidden="true"><img src="/neuroalign-mark-ivory.png" alt="" width="854" height="757" /></div>
          <div className="auth-story-copy">
            <h2>{t(language, "authArtTitle")}</h2>
            <p>{t(language, "authArtCopy")}</p>
          </div>
          <div className="auth-story-foot"><span className="auth-story-foot-mark" aria-hidden="true" />{t(language, "authArtFoot")}</div>
        </aside>
      </section>
    </main>
  );
}
