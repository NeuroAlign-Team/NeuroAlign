"use client";

import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase, supabaseConfigured } from "@/lib/supabase";
import { t, type Language } from "@/ui/i18n";

type AuthGateProps = {
  children: ReactNode;
  language: Language;
  onLanguageChange: (language: Language) => void;
};

const AccountActionsContext = createContext<{ userId: string; signOut: () => void } | null>(null);

export function useAccountActions() {
  const actions = useContext(AccountActionsContext);
  if (!actions) throw new Error("Account actions are only available inside AuthGate.");
  return actions;
}

function readCachedUserFromStorage(): User | null {
  if (typeof window === "undefined") return null;
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith("sb-") || !key.endsWith("-auth-token")) continue;
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as { user?: User; currentSession?: { user?: User } } | null;
      const candidate = parsed?.user ?? parsed?.currentSession?.user;
      if (candidate?.id) return candidate;
    }
  } catch {
    // Fall back to async getSession check.
  }
  return null;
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
  const [authReady, setAuthReady] = useState(false);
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
      setAuthReady(true);
      return;
    }

    let active = true;
    const cachedUser = readCachedUserFromStorage();
    if (cachedUser) {
      setUser(cachedUser);
      setAuthReady(true);
    }
    void supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!active) return;
        setUser(data.session?.user ?? null);
        setAuthReady(true);
      })
      .catch(() => {
        if (active) setAuthReady(true);
      });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") {
        setRecoveryMode(true);
        setUser(null);
      } else {
        setUser(session?.user ?? null);
      }
      setAuthReady(true);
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
    const currentUserId = user?.id;
    setUser(null);
    if (currentUserId) {
      try {
        localStorage.removeItem(`neuroalign.patient-profile.v1.${currentUserId}`);
        localStorage.removeItem(`neuroalign.session-checkins.v1.${currentUserId}`);
        localStorage.removeItem(`neuroalign.session-history.v1.${currentUserId}`);
      } catch {
        // Ignore storage cleanup errors.
      }
    }
    try {
      const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
      setError(signOutError ? "accountProblem" : null);
    } catch {
      setError(null);
    }
  }

  function toggleAuthMode() {
    setMode((currentMode) => currentMode === "sign-in" ? "sign-up" : "sign-in");
    setPassword("");
    setNotice(null);
    setError(null);
    setShowPassword(false);
  }

  if (!supabaseConfigured || !supabase) {
    return (
      <main className="auth-page" lang={language}>
        <section className="auth-standalone" aria-labelledby="auth-title">
          <div className="auth-topbar mb-8">
            <div className="auth-brand"><span className="auth-brand-mark" aria-hidden="true"><img src="/neuroalign-mark-ivory.png" alt="" /></span><span>{t(language, "appName")}</span></div>
            <div className="auth-language" role="group" aria-label={t(language, "languageLabel")}>
              <button type="button" aria-pressed={language === "en"} onClick={() => onLanguageChange("en")}>EN</button>
              <button type="button" aria-pressed={language === "ta"} onClick={() => onLanguageChange("ta")}>தமிழ்</button>
            </div>
          </div>
          <h1 className="m-0 max-w-full break-words text-2xl font-extrabold leading-tight" id="auth-title">{t(language, "serviceNotReady")}</h1>
          <p className="mb-0 mt-3 leading-relaxed text-[#bac4cc]">{t(language, "serviceNotReadyLead")}</p>
        </section>
      </main>
    );
  }

  if (!authReady) {
    return (
      <main className="app-shell" lang={language} aria-busy="true">
        <h1 className="sr-only">{t(language, "appName")}</h1>
        <p className="sr-only" role="status">{t(language, "authWorking")}</p>
      </main>
    );
  }

  if (recoveryMode) {
    return (
      <main className="auth-page" lang={language}>
        <section className="auth-standalone" aria-labelledby="auth-title">
          <div className="auth-topbar mb-8">
            <div className="auth-brand"><span className="auth-brand-mark" aria-hidden="true"><img src="/neuroalign-mark-ivory.png" alt="" /></span><span>{t(language, "appName")}</span></div>
            <div className="auth-language" role="group" aria-label={t(language, "languageLabel")}>
              <button type="button" aria-pressed={language === "en"} onClick={() => onLanguageChange("en")}>EN</button>
              <button type="button" aria-pressed={language === "ta"} onClick={() => onLanguageChange("ta")}>தமிழ்</button>
            </div>
          </div>
          <h1 id="auth-title">{t(language, "newPassword")}</h1>
          <form className="auth-form" onSubmit={(event) => void updatePassword(event)}>
            <label className="auth-field" htmlFor="new-password">{t(language, "newPassword")}
              <input
                id="new-password"
                className="auth-input"
                autoComplete="new-password"
                type="password"
                minLength={8}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? "auth-recovery-error" : undefined}
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                required
              />
            </label>
            <button className="auth-submit" disabled={sending} type="submit">{t(language, "savePassword")}</button>
          </form>
          <div className="auth-links">
            <button className="auth-link" type="button" onClick={() => { setRecoveryMode(false); setError(null); setNotice(null); }}>{t(language, "backToSignIn")}</button>
          </div>
          {error && <p id="auth-recovery-error" className="auth-message" data-kind="error" role="alert">{t(language, error)}</p>}
        </section>
      </main>
    );
  }

  if (user) {
    return (
      <AccountActionsContext.Provider value={{ userId: user.id, signOut: () => void signOut() }}>
        {notice === "passwordUpdated" && (
          <div className="auth-toast" role="status" aria-live="polite">
            <span>{t(language, "passwordUpdated")}</span>
            <button type="button" onClick={() => setNotice(null)} aria-label={t(language, "dismissLabel")}>×</button>
          </div>
        )}
        {children}
      </AccountActionsContext.Provider>
    );
  }

  const noticeCopy = notice ? t(language, notice) : null;
  const authErrorId = error ? "auth-error-message" : undefined;

  return (
    <main className="auth-page" lang={language}>
      <section className="auth-layout" aria-labelledby="auth-title">
        <div className="auth-main">
          <div className="auth-topbar">
            <div className="auth-brand"><span className="auth-brand-mark" aria-hidden="true"><img src="/neuroalign-mark-transparent.png" alt="" /></span><span>{t(language, "appName")}</span></div>
            <div className="auth-language" role="group" aria-label={t(language, "languageLabel")}>
              <button type="button" aria-pressed={language === "en"} onClick={() => onLanguageChange("en")}>EN</button>
              <button type="button" aria-pressed={language === "ta"} onClick={() => onLanguageChange("ta")}>தமிழ்</button>
            </div>
          </div>
          <div className="auth-form-area">
            <p className="auth-kicker">{t(language, "homeTag")}</p>
            <h1 className="auth-heading" id="auth-title">{t(language, mode === "sign-up" ? "createAccountTitle" : "signInTitle")}</h1>
            <p className="auth-description">{t(language, mode === "sign-up" ? "createAccountLead" : "signInLead")}</p>
            <form className="auth-form" onSubmit={(event) => void submitCredentials(event)}>
              <div className="auth-field">
                <label htmlFor="sign-in-email">{t(language, "emailLabel")}</label>
                <input
                  id="sign-in-email"
                  className="auth-input"
                  autoComplete="email"
                  type="email"
                  inputMode="email"
                  placeholder="name@example.com"
                  aria-invalid={Boolean(error)}
                  aria-describedby={authErrorId}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
              </div>
              <div className="auth-field">
                <label htmlFor="sign-in-password">{t(language, "passwordLabel")}</label>
                <div className="auth-password">
                  <input
                    id="sign-in-password"
                    className="auth-input"
                    autoComplete={mode === "sign-up" ? "new-password" : "current-password"}
                    type={showPassword ? "text" : "password"}
                    minLength={mode === "sign-up" ? 8 : undefined}
                    aria-invalid={Boolean(error)}
                    aria-describedby={authErrorId}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                  />
                  <button
                    type="button"
                    aria-label={t(language, showPassword ? "hidePasswordLabel" : "showPasswordLabel")}
                    onClick={() => setShowPassword((value) => !value)}
                  >
                    {t(language, showPassword ? "hidePassword" : "showPassword")}
                  </button>
                </div>
              </div>
              <button className="auth-submit" disabled={sending} type="submit">
                {sending ? t(language, "authWorking") : t(language, mode === "sign-up" ? "createAccount" : "signInAction")}
              </button>
            </form>
            <div className="auth-links">
              <button className="auth-link" type="button" onClick={toggleAuthMode}>
                {t(language, mode === "sign-in" ? "needAccount" : "existingAccount")}
              </button>
              {mode === "sign-in" && <button className="auth-link" type="button" onClick={() => void sendPasswordReset()}>{t(language, "forgotPassword")}</button>}
            </div>
            {mode === "sign-in" && <p className="auth-stay-signed">{t(language, "staySignedIn")}</p>}
            {noticeCopy && <p className="auth-message" role="status">{noticeCopy}</p>}
            {error && <p id="auth-error-message" className="auth-message" data-kind="error" role="alert">{t(language, error)}</p>}
          </div>
        </div>
        <aside className="auth-story" aria-label={t(language, "authArtTitle")}>
          <div className="auth-story-art" aria-hidden="true">
            <svg className="auth-motion-art" viewBox="0 0 520 420" fill="none">
              <defs>
                <radialGradient id="auth-orb-fill" cx="0" cy="0" r="1" gradientTransform="translate(231 174) rotate(58) scale(132)">
                  <stop stopColor="#28536A" stopOpacity=".84" />
                  <stop offset=".66" stopColor="#102A3D" stopOpacity=".72" />
                  <stop offset="1" stopColor="#0A1C2B" stopOpacity=".16" />
                </radialGradient>
                <linearGradient id="auth-orbit-color" x1="86" y1="138" x2="431" y2="283" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#5BC7F4" stopOpacity=".12" />
                  <stop offset=".52" stopColor="#5BC7F4" />
                  <stop offset="1" stopColor="#E0BD70" stopOpacity=".68" />
                </linearGradient>
              </defs>
              <circle className="auth-orb-aura" cx="260" cy="208" r="137" />
              <ellipse className="auth-orbit auth-orbit-wide" cx="260" cy="208" rx="190" ry="106" transform="rotate(-21 260 208)" />
              <ellipse className="auth-orbit auth-orbit-tall" cx="260" cy="208" rx="140" ry="170" transform="rotate(31 260 208)" />
              <ellipse className="auth-orbit auth-orbit-inner" cx="260" cy="208" rx="111" ry="62" transform="rotate(-21 260 208)" />
              <circle className="auth-orb-core" cx="260" cy="208" r="72" />
              <circle className="auth-orb-highlight" cx="232" cy="174" r="3" />
              <circle className="auth-orb-highlight auth-orb-highlight-small" cx="284" cy="239" r="2" />
              <g className="auth-motion-runner">
                <circle className="auth-motion-runner-halo" r="9">
                  <animate attributeName="r" values="7;11;7" dur="2.4s" repeatCount="indefinite" />
                </circle>
                <circle className="auth-motion-runner-core" r="3" />
                <animateMotion
                  dur="8s"
                  repeatCount="indefinite"
                  path="M 82 139 A 190 106 -21 1 1 438 277 A 190 106 -21 1 1 82 139"
                />
              </g>
            </svg>
          </div>
          <div className="auth-story-copy">
            <h2>{t(language, "authArtTitle")}</h2>
          </div>
          <div className="auth-story-foot"><span className="auth-story-foot-mark" aria-hidden="true" />{t(language, "authArtFoot")}</div>
        </aside>
      </section>
    </main>
  );
}
