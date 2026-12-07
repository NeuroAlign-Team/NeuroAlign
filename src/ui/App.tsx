import { useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  Armchair,
  ArrowLeft,
  ArrowRight,
  Barbell,
  Check,
  CheckCircle,
  ClockCounterClockwise,
  DownloadSimple,
  House,
  Play,
  ShieldCheck,
  Sun,
  VideoCamera,
  WarningCircle,
  ChartBar,
  Ruler,
  SignOut,
} from "@phosphor-icons/react";
import Collector from "@/pages/Collector";
import AuthGate, { useAccountActions } from "@/ui/AuthGate";
import ExpandingTabs, { type ExpandingTabItem } from "@/components/ui/expanding-tabs";
import { useSession, type Exercise, type Light, type Mode, type Side } from "@/ui/hooks/useSession";
import type { MessageKey as CoreMessageKey } from "@/types";
import { t, type Language, type MessageKey as UiMessageKey } from "@/ui/i18n";
import { unlockAudio } from "@/ui/audio";
import "../styles/globals.css";

type Screen = "home" | "setup" | "placement" | "calibration" | "exercise" | "summary" | "history";
type NavigationValue = "home" | "train" | "history" | "report";

function navigationItems(language: Language): ExpandingTabItem[] {
  return [
    { label: t(language, "navHome"), value: "home", icon: House },
    { label: t(language, "navTrain"), value: "train", icon: Barbell },
    { label: t(language, "navHistory"), value: "history", icon: ClockCounterClockwise },
    { label: t(language, "navReport"), value: "report", icon: ChartBar },
  ];
}

function modeName(mode: Mode, language: Language) {
  return t(language, mode === "stroke" ? "stroke" : mode === "frozen" ? "shoulder" : "gym");
}

function exerciseName(exercise: Exercise, language: Language) {
  return t(language, exercise === "front_raise" ? "frontRaise" : "sideRaise");
}

const feedbackCopyKey: Record<CoreMessageKey, UiMessageKey> = {
  good_form: "goodForm",
  keep_shoulders_down: "keepShouldersDown",
  lean_left: "straightenBack",
  lean_right: "straightenBack",
  straighten_back: "straightenBack",
  lift_higher: "liftHigher",
  rep_counted: "goodForm",
  rep_blocked: "straightenBack",
  move_into_view: "moveIntoView",
};

function StepProgress({ current, language }: { current: number; language: Language }) {
  const labels: UiMessageKey[] = ["setup", "placementStep", "calibrationStep"];
  return (
    <ol className="mb-7 flex items-center gap-2" aria-label={t(language, "setupProgress")}>
      {labels.map((label, index) => (
        <li key={label} className="flex min-w-0 flex-1 items-center gap-2">
          <span
            className={`grid size-8 shrink-0 place-items-center rounded-full border text-sm font-extrabold ${
              index <= current ? "border-[#FFFEF2]/50 bg-[#FFFEF2]/15 text-[#FFFDF4]" : "border-white/10 bg-white/[.025] text-[#91a3b2]"
            }`}
            aria-current={index === current ? "step" : undefined}
          >
            {index < current ? <Check size={16} weight="bold" /> : index + 1}
          </span>
          <span className={`hidden truncate text-xs font-bold sm:block ${index <= current ? "text-[#d4d6cf]" : "text-[#91a3b2]"}`}>
            {t(language, label)}
          </span>
          {index < labels.length - 1 && <span className="h-px min-w-3 flex-1 bg-white/10" />}
        </li>
      ))}
    </ol>
  );
}

function LanguageSwitch({ language, onChange }: { language: Language; onChange: (language: Language) => void }) {
  return (
    <div className="language-switch" aria-label="Language">
      <button className="language-option" type="button" aria-pressed={language === "en"} onClick={() => onChange("en")}>
        EN
      </button>
      <button className="language-option" type="button" aria-pressed={language === "ta"} onClick={() => onChange("ta")}>
        தமிழ்
      </button>
    </div>
  );
}

function Header({
  language,
  onLanguageChange,
  navigation,
  onNavigate,
}: {
  language: Language;
  onLanguageChange: (language: Language) => void;
  navigation: NavigationValue;
  onNavigate: (value: string) => void;
}) {
  const { signOut } = useAccountActions();
  return (
    <header className="app-header">
      <div className="brand" aria-label={t(language, "appName")}>
        <div className="brand-mark" aria-hidden="true"><img className="brand-logo" src="/neuroalign-mark-ivory.png" alt="" width="854" height="757" /></div>
        <div className="brand-name">{t(language, "appName")}</div>
      </div>
      <nav className="hidden lg:block" aria-label={`${t(language, "appName")} navigation`}>
        <ExpandingTabs
          tabs={navigationItems(language)}
          activeTab={navigation}
          onTabChange={onNavigate}
          ariaLabel={`${t(language, "appName")} navigation`}
          className="desktop-nav"
          alwaysShowLabels
        />
      </nav>
      <div className="header-actions">
        <LanguageSwitch language={language} onChange={onLanguageChange} />
        <button className="account-button" type="button" onClick={signOut} aria-label={t(language, "signOut")} title={t(language, "signOut")}>
          <SignOut size={18} aria-hidden="true" />
          <span>{t(language, "signOut")}</span>
        </button>
      </div>
    </header>
  );
}

function MobileNavigation({ active, language, onNavigate }: { active: NavigationValue; language: Language; onNavigate: (value: string) => void }) {
  return (
    <nav className="mobile-nav" aria-label={`${t(language, "appName")} navigation`}>
      <ExpandingTabs tabs={navigationItems(language)} activeTab={active} onTabChange={onNavigate} ariaLabel={`${t(language, "appName")} navigation`} alwaysShowLabels />
    </nav>
  );
}

function ScreenHeading({
  eyebrow,
  title,
  description,
  id,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  id?: string;
}) {
  return (
    <div className="mb-7">
      {eyebrow && <div className="eyebrow">{eyebrow}</div>}
      <h1 className="screen-heading" id={id}>{title}</h1>
      {description && <p className="screen-description">{description}</p>}
    </div>
  );
}

function SetupCard({
  pressed,
  icon,
  title,
  detail,
  onClick,
}: {
  pressed: boolean;
  icon: ReactNode;
  title: string;
  detail: string;
  onClick: () => void;
}) {
  return (
    <button className="choice-card" type="button" aria-pressed={pressed} onClick={onClick}>
      <span className="choice-icon" aria-hidden="true">{icon}</span>
      <span className="min-w-0"><span className="choice-title">{title}</span>{detail && <span className="choice-detail">{detail}</span>}</span>
      {pressed && <CheckCircle className="ml-auto shrink-0 text-[#FFFEF2]" size={22} weight="fill" aria-hidden="true" />}
    </button>
  );
}

function PracticePreview({ exercise, side, language }: { exercise: Exercise; side: Side; language: Language }) {
  const isLeft = side === "left";
  const raisedArm = exercise === "front_raise"
    ? "M207 91 C224 88 239 80 250 66 C260 53 266 37 273 21"
    : "M207 91 C226 89 246 85 267 80 L295 80";

  return (
    <aside className="practice-preview" aria-label={t(language, "practicePreview")}>
      <div className="preview-topline"><span className="eyebrow">{t(language, "practicePreview")}</span><span className="preview-dot" /></div>
      <svg className="preview-figure" viewBox="0 0 360 250" role="img" aria-label={`${exerciseName(exercise, language)} · ${t(language, side)} ${t(language, "armLabel")}`}>
        <defs>
          <linearGradient id="skin" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#f1c8a8" /><stop offset=".52" stopColor="#d7a17e" /><stop offset="1" stopColor="#a97055" /></linearGradient>
          <linearGradient id="shirt" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fffef2" /><stop offset=".55" stopColor="#e7e8df" /><stop offset="1" stopColor="#c8d0d0" /></linearGradient>
          <linearGradient id="trousers" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#304a63" /><stop offset="1" stopColor="#172d43" /></linearGradient>
          <linearGradient id="chair" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#8495a0" /><stop offset="1" stopColor="#526777" /></linearGradient>
          <filter id="figure-shadow" x="-30%" y="-20%" width="160%" height="160%"><feDropShadow dx="0" dy="3" stdDeviation="3" floodColor="#020914" floodOpacity=".32" /></filter>
        </defs>
        <g transform={isLeft ? "translate(360 0) scale(-1 1)" : undefined}>
          <g fill="none" stroke="url(#chair)" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round"><path d="M118 122v55h124v-55M128 177v34m104-34v34m-104-11h104" /><path d="M132 166h96" strokeWidth="3" opacity=".65" /></g>
          <g filter="url(#figure-shadow)">
            <path d="M148 168 Q180 181 212 168 L216 207 Q200 216 180 216 Q159 216 144 207Z" fill="url(#trousers)" />
            <path d="M149 205 Q161 210 175 207 L173 220 Q157 226 142 221Z" fill="url(#shirt)" />
            <path d="M185 207 Q200 210 211 205 L220 221 Q203 227 186 221Z" fill="url(#shirt)" />
            <path d="M154 213h19m18 0h17" stroke="#aab3b0" strokeWidth="1.5" opacity=".8" />

            <path d="M158 41 C157 25 165 13 180 13 C195 13 203 25 201 42 L199 55 C197 68 189 75 180 75 C170 75 162 68 160 55Z" fill="url(#skin)" />
            <path d="M158 42 C155 27 161 11 175 8 C188 4 201 13 203 29 L202 43 Q195 37 192 26 C183 36 171 41 158 42Z" fill="#102237" />
            <path d="M159 37 Q155 42 160 48m40-11q5 5 0 11" fill="none" stroke="#b77f62" strokeWidth="2" />
            <path d="M172 48q3 2 5 0m8 0q3 2 5 0" fill="none" stroke="#26374a" strokeWidth="2.2" strokeLinecap="round" />
            <path d="m181 49-2 7 4 1" fill="none" stroke="#b77f62" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M176 62q5 3 10 0" fill="none" stroke="#8a5548" strokeWidth="1.8" strokeLinecap="round" />
            <path d="M171 69h18v15h-18z" fill="url(#skin)" />
            <path d="M153 81 Q166 72 180 75 Q195 72 207 81 L222 139 Q180 153 138 139Z" fill="url(#shirt)" stroke="#fffef2" strokeWidth="1.4" />
            <path d="m170 77 10 11 11-11" fill="none" stroke="#9da9a7" strokeWidth="2" />
            <path d="M180 89v47m-22-51 22 4 23-4" fill="none" stroke="#c5cbc5" strokeWidth="1.3" opacity=".8" />
            <path d="M156 83 C145 86 139 95 140 108 L145 143" fill="none" stroke="url(#skin)" strokeWidth="17" strokeLinecap="round" />
            <path d="M156 83 C145 86 139 95 140 108 L145 143" fill="none" stroke="#f0c4a3" strokeWidth="4" strokeLinecap="round" opacity=".7" />
            <path d={raisedArm} fill="none" stroke="#9b674f" strokeWidth="20" strokeLinecap="round" strokeLinejoin="round" />
            <path d={raisedArm} fill="none" stroke="url(#skin)" strokeWidth="15" strokeLinecap="round" strokeLinejoin="round" />
            <path d={raisedArm} fill="none" stroke="#f0c4a3" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" opacity=".62" />
            <path d="M269 25 Q272 15 276 10" fill="none" stroke="url(#skin)" strokeWidth="12" strokeLinecap="round" />
            <path d="M202 92q-5 7-4 16m-50 24q4 2 8 0" fill="none" stroke="#a97055" strokeWidth="1.5" opacity=".8" />
            <circle cx="207" cy="91" r="4" fill="#FFFDF4" />
          </g>
        </g>
      </svg>
      <div className="preview-caption">
        <strong>{exerciseName(exercise, language)}</strong>
        <span>{t(language, side)} {t(language, "armLabel")}</span>
      </div>
    </aside>
  );
}

function CameraView({
  videoRef,
  light,
  cameraReady,
  language,
}: {
  videoRef: Ref<HTMLVideoElement>;
  light: Light;
  cameraReady: boolean;
  language: Language;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    canvas.width = 640;
    canvas.height = 400;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = "#FFFEF2";
    context.fillStyle = "#FFFEF2";
    context.lineWidth = 4;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.globalAlpha = 0.75;
    const bones: [number, number, number, number][] = [
      [320, 137, 320, 242], [320, 164, 240, 169], [320, 164, 400, 169],
      [240, 169, 190, 244], [400, 169, 450, 244], [278, 242, 362, 242],
    ];
    for (const [x1, y1, x2, y2] of bones) {
      context.beginPath();
      context.moveTo(x1, y1);
      context.lineTo(x2, y2);
      context.stroke();
    }
    context.beginPath();
    context.arc(320, 105, 30, 0, Math.PI * 2);
    context.stroke();
    for (const [x, y] of [[320, 164], [240, 169], [400, 169]]) {
      context.beginPath();
      context.arc(x, y, 4, 0, Math.PI * 2);
      context.fill();
    }
  }, []);

  return (
    <div className="camera-panel" data-light={light}>
      {cameraReady ? (
        <video ref={videoRef} className="camera-video" playsInline muted aria-label="Mirrored camera preview" />
      ) : (
        <div className="camera-placeholder" aria-hidden="true">
          <span className="sr-only">Upper-body framing guide</span>
        </div>
      )}
      <canvas ref={canvasRef} className="skeleton-overlay" aria-hidden="true" />
      <div className="camera-hud">
        <span className="pill"><span className="status-dot" /> {t(language, cameraReady ? "cameraOn" : "demoView")}</span>
        <span className="pill">{t(language, cameraReady ? (light === "red" ? "formCheck" : light === "yellow" ? "adjust" : "readyStatus") : "cameraOff")}</span>
      </div>
    </div>
  );
}

function LeanChart({ values, label }: { values: number[]; label: string }) {
  const points = useMemo(() => {
    if (!values.length) return "0,96 600,96";
    return values.map((value, index) => `${(index / Math.max(1, values.length - 1)) * 600},${150 - Math.min(value, 12) * 9}`).join(" ");
  }, [values]);
  return (
    <div className="surface chart-wrap">
      <div className="mb-2 flex items-center justify-between"><strong>{label}</strong><span className="pill">°</span></div>
      <svg viewBox="0 0 600 170" role="img" aria-label={label} className="h-36 w-full overflow-visible">
        {[42, 78, 114, 150].map((y) => <line key={y} x1="0" x2="600" y1={y} y2={y} stroke="rgba(255,255,255,.07)" strokeDasharray="4 7" />)}
        <polyline points={points} fill="none" stroke="#FFFEF2" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

function NeuroAlignExperience({ language, setLanguage }: { language: Language; setLanguage: (language: Language) => void }) {
  const [screen, setScreen] = useState<Screen>("home");
  const mode: Mode = "stroke";
  const [exercise, setExercise] = useState<Exercise>("front_raise");
  const [side, setSide] = useState<Side>("right");
  const [calibrationProgress, setCalibrationProgress] = useState(0);
  const [calibrationReady, setCalibrationReady] = useState(false);
  const [creatingReport, setCreatingReport] = useState(false);
  const reducedMotion = useReducedMotion();
  const session = useSession({ mode, exercise, side, language });
  const copy = (key: UiMessageKey) => t(language, key);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    if (screen !== "calibration") return;
    setCalibrationProgress(0);
    setCalibrationReady(false);
    const started = Date.now();
    const timer = window.setInterval(() => {
      const progress = Math.min(100, Math.round(((Date.now() - started) / 3_000) * 100));
      setCalibrationProgress(progress);
      if (progress >= 100) {
        setCalibrationReady(true);
        window.clearInterval(timer);
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [screen]);

  useEffect(() => {
    if (screen === "summary") session.stopCamera();
  }, [screen]);

  const activeNavigation: NavigationValue = screen === "home"
    ? "home"
    : screen === "history"
      ? "history"
      : screen === "summary"
        ? "report"
        : "train";

  function navigate(value: string) {
    const next = value as NavigationValue;
    if (screen === "placement" || screen === "calibration") session.stopCamera();
    if (session.running) {
      session.finishSession();
      setScreen("summary");
      return;
    }
    if (next === "home") setScreen("home");
    if (next === "history") setScreen("history");
    if (next === "report") setScreen(session.summary ? "summary" : "history");
    if (next === "train") setScreen("setup");
  }

  function beginSetup() {
    void unlockAudio();
    setScreen("setup");
  }

  function finishSession() {
    session.finishSession();
    setScreen("summary");
  }

  async function downloadPdf() {
    if (!session.summary || creatingReport) return;
    setCreatingReport(true);
    try {
      const { buildReport } = await import("@/report/pdf");
      const blob = await buildReport(session.summary, {
        modeName: modeName(session.summary.mode, "en"),
        exerciseName: exerciseName(session.summary.exercise, "en"),
        side,
        leanHistory: session.leanHistory,
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `neuroalign-session-${new Date(session.summary.startedAt).toISOString().slice(0, 10)}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      console.error("Unable to create the session report", error);
      window.alert("The report could not be created. Please try again.");
    } finally {
      setCreatingReport(false);
    }
  }

  return (
    <div className="app-shell">
      <div className="app-frame">
        <Header language={language} onLanguageChange={setLanguage} navigation={activeNavigation} onNavigate={navigate} />
        <main className="screen-wrap" key={screen}>
          <motion.div
            initial={reducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.22, ease: "easeOut" }}
            className="flex min-h-full flex-1 flex-col"
          >
            {screen === "home" && (
              <section className="hero-grid" aria-labelledby="welcome-title">
                <div className="hero-copy">
                  <div className="eyebrow">{copy("homeTag")}</div>
                  <h1 className="hero-title" id="welcome-title">{language === "en" ? <>Practice your<br /><em>arm raise at home.</em></> : copy("homeTitle")}</h1>
                  <p className="hero-lede">{copy("homeLead")}</p>
                  <div className="button-row">
                    <button className="primary-button" type="button" onClick={beginSetup}>{copy("start")} <ArrowRight size={20} weight="bold" /></button>
                    <span className="pill"><ShieldCheck size={17} /> {copy("trainingAid")}</span>
                  </div>
                  <div className="safety-note mt-7"><WarningCircle size={21} className="mt-0.5 shrink-0 text-[#f1bc3b]" /><span><strong>{copy("safetyTitle")}</strong><br />{copy("safetyCopy")}</span></div>
                </div>
                <div className="hero-art" aria-hidden="true">
                  <div className="hero-logo-wrap">
                    <img className="hero-logo" src="/neuroalign-mark-ivory.png" alt="" width="854" height="757" fetchPriority="high" decoding="async" />
                  </div>
                </div>
                  <div className="home-flow">
                    <div className="home-flow-title">{copy("sessionFlow")}</div>
                    {[
                      { key: "flowExercise" as const, icon: <Barbell size={21} /> },
                      { key: "flowCamera" as const, icon: <VideoCamera size={21} /> },
                      { key: "flowFeedback" as const, icon: <CheckCircle size={21} /> },
                    ].map((step, index) => (
                      <div className="home-flow-step" key={step.key}>
                        <span className="home-flow-number">0{index + 1}</span>
                        <span className="home-flow-icon" aria-hidden="true">{step.icon}</span>
                        <span>{copy(step.key)}</span>
                      </div>
                    ))}
                  </div>
              </section>
            )}

            {screen === "setup" && (
              <section className="flex flex-1 flex-col" aria-labelledby="setup-title">
                <StepProgress current={0} language={language} />
                <ScreenHeading id="setup-title" eyebrow={copy("stroke")} title={copy("setUp")} description={copy("setUpLead")} />
                <div className="setup-layout">
                  <div className="setup-options">
                    <div className="practice-context">
                      <span className="choice-icon" aria-hidden="true"><Armchair size={22} /></span>
                      <div><strong>{copy("strokeDetail")}</strong><p>{copy("practiceContext")}</p></div>
                    </div>
                    <div>
                      <div className="eyebrow">{copy("exercise")}</div>
                      <div className="content-grid grid-cols-1 sm:grid-cols-2">
                        <SetupCard pressed={exercise === "front_raise"} icon={<ArrowRight className="-rotate-45" size={22} />} title={copy("frontRaise")} detail="" onClick={() => setExercise("front_raise")} />
                        <SetupCard pressed={exercise === "side_raise"} icon={<ArrowRight size={22} />} title={copy("sideRaise")} detail="" onClick={() => setExercise("side_raise")} />
                      </div>
                    </div>
                    <div>
                      <div className="eyebrow">{copy("weakArm")}</div>
                      <div className="button-row">
                        <button className={side === "left" ? "primary-button" : "secondary-button"} aria-pressed={side === "left"} type="button" onClick={() => setSide("left")}>{copy("left")}</button>
                        <button className={side === "right" ? "primary-button" : "secondary-button"} aria-pressed={side === "right"} type="button" onClick={() => setSide("right")}>{copy("right")}</button>
                      </div>
                    </div>
                  </div>
                  <PracticePreview exercise={exercise} side={side} language={language} />
                </div>
                <div className="step-footer"><button className="quiet-button" type="button" onClick={() => setScreen("home")}><ArrowLeft size={18} /> {copy("navHome")}</button><div className="button-row"><button className="primary-button" type="button" onClick={() => setScreen("placement")}>{copy("continue")} <ArrowRight size={19} weight="bold" /></button></div></div>
              </section>
            )}

            {screen === "placement" && (
              <section className="flex flex-1 flex-col" aria-labelledby="placement-title">
                <StepProgress current={1} language={language} />
                <ScreenHeading id="placement-title" eyebrow={`${modeName(mode, language)} · ${exerciseName(exercise, language)}`} title={copy("placement")} description={copy("placementLead")} />
                <div className="grid flex-1 items-start gap-6 lg:grid-cols-[1fr_1.1fr]">
                  <div className="content-grid">
                    <div className="surface flex items-start gap-4 p-5"><span className="choice-icon"><Ruler size={23} /></span><div><strong>{copy("distance")}</strong><p className="choice-detail">{copy("distanceDetail")}</p></div></div>
                    <div className="surface flex items-start gap-4 p-5"><span className="choice-icon"><VideoCamera size={23} /></span><div><strong>{copy("fullView")}</strong><p className="choice-detail">{copy("fullViewDetail")}</p></div></div>
                    <div className="surface flex items-start gap-4 p-5"><span className="choice-icon"><Sun size={23} /></span><div><strong>{copy("lighting")}</strong><p className="choice-detail">{copy("lightingDetail")}</p></div></div>
                  </div>
                  <div>
                    <CameraView videoRef={session.attachVideo} light="green" cameraReady={session.cameraStatus === "ready"} language={language} />
                    <p className="permission-notice mt-3"><ShieldCheck size={19} className="shrink-0 text-[#FFFEF2]" />{copy("cameraPermission")}</p>
                    {session.cameraStatus === "denied" || session.cameraStatus === "missing" || session.cameraStatus === "error" ? (
                      <div role="alert" className="mt-4 flex items-start gap-2 rounded-2xl border border-[#e5908d]/25 bg-[#e5908d]/[.07] p-4 text-sm text-[#f2d2ce]"><WarningCircle size={20} className="mt-0.5 shrink-0" />{copy(session.cameraError)}</div>
                    ) : null}
                  </div>
                </div>
                <div className="step-footer">
                  <button className="quiet-button" type="button" onClick={() => { session.stopCamera(); setScreen("setup"); }}><ArrowLeft size={18} /> {copy("setup")}</button>
                  <div className="button-row">
                    {session.cameraStatus === "idle" || session.cameraStatus === "denied" || session.cameraStatus === "missing" || session.cameraStatus === "error" ? (
                      <button className="primary-button" type="button" onClick={() => void session.startCamera()}>
                        <VideoCamera size={19} /> {copy("enableCamera")}
                      </button>
                    ) : null}
                    <button className={session.cameraStatus === "ready" ? "primary-button" : "secondary-button"} type="button" onClick={() => setScreen("calibration")} disabled={session.cameraStatus === "requesting"}>
                      {session.cameraStatus === "ready" ? copy("continue") : copy("demoMode")} <ArrowRight size={19} weight="bold" />
                    </button>
                  </div>
                </div>
              </section>
            )}

            {screen === "calibration" && (
              <section className="flex flex-1 flex-col" aria-labelledby="calibration-title">
                <StepProgress current={2} language={language} />
                <div className="grid flex-1 items-center gap-8 md:grid-cols-[.85fr_1.15fr]">
                  <div>
                    <div className="eyebrow">{copy("calibration")}</div>
                    <h1 className="screen-heading" id="calibration-title">{calibrationReady ? copy("calibrationReady") : copy("holdStill")}</h1>
                    <p className="screen-description">{copy("calibrationLead")}</p>
                    <div className="mt-7 flex items-center gap-3">
                      <span className="pill"><span className={`status-dot ${session.cameraStatus !== "ready" ? "!bg-[#e3b969] !text-[#e3b969]" : ""}`} />{session.cameraStatus === "ready" ? copy("cameraReady") : copy("demoSession")}</span>
                    </div>
                  </div>
                  <div className="surface flex flex-col items-center justify-center gap-7 p-7 sm:p-10">
                    <div className="relative grid size-56 place-items-center rounded-full" style={{ background: `conic-gradient(var(--teal) ${calibrationProgress * 3.6}deg, rgba(255,255,255,.08) 0deg)` }}>
                      <div className="grid size-[calc(100%-12px)] place-items-center rounded-full bg-[#0B1726] text-center shadow-[inset_0_3px_14px_rgba(7,20,34,.55)]">
                        <div><div className="tabular text-5xl font-extrabold tracking-[-.06em]">{calibrationReady ? <Check size={46} className="mx-auto text-[#FFFEF2]" weight="bold" /> : (3 - Math.floor((calibrationProgress / 100) * 3))}</div><div className="mt-2 text-sm font-bold text-[#bac4cc]">{calibrationReady ? copy("cameraReady") : `${Math.ceil((100 - calibrationProgress) * 0.03)}s`}</div></div>
                      </div>
                    </div>
                    <CameraView videoRef={session.attachVideo} light="green" cameraReady={session.cameraStatus === "ready"} language={language} />
                  </div>
                </div>
                <div className="step-footer"><button className="quiet-button" type="button" onClick={() => setScreen("placement")}><ArrowLeft size={18} /> {copy("placementStep")}</button><div className="button-row"><button className="primary-button" type="button" disabled={!calibrationReady} onClick={() => { session.startSession(); setScreen("exercise"); }}>{copy("beginSession")} <Play size={18} weight="fill" /></button></div></div>
              </section>
            )}

            {screen === "exercise" && (
              <section className="flex flex-1 flex-col" aria-labelledby="exercise-title">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                  <div><div className="eyebrow">{modeName(mode, language)} · {exerciseName(exercise, language)}</div><h1 className="screen-heading mb-0" id="exercise-title">{copy("exerciseTitle")}</h1></div>
                  <span className="pill"><span className="status-dot" /> {copy("demoSession")}</span>
                </div>
                <div className="training-layout">
                  <div>
                    <CameraView videoRef={session.attachVideo} light={session.light} cameraReady={session.cameraStatus === "ready"} language={language} />
                    <div className="feedback-banner mt-4" data-light={session.light} role="status" aria-live="polite">
                      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white/[.06]">
                        {session.light === "green" ? <CheckCircle size={23} weight="fill" className="text-[#79ba94]" /> : <WarningCircle size={23} weight="fill" className={session.light === "red" ? "text-[#e5908d]" : "text-[#e3b969]"} />}
                      </span>
                      <div><div className="font-extrabold">{copy(feedbackCopyKey[session.message])}</div><div className="mt-1 text-xs text-[#bac4cc]">{copy("ruleCheck")} · {session.light.toUpperCase()}</div></div>
                    </div>
                  </div>
                  <aside className="training-sidebar" aria-label="Session feedback">
                    <div className="metric-grid">
                      <div className="metric-card"><div className="metric-label">{copy("trueReps")}</div><div className="metric-value text-[#79ba94]">{session.trueReps}</div></div>
                      <div className="metric-card"><div className="metric-label">{copy("blockedReps")}</div><div className="metric-value text-[#e5908d]">{session.blockedReps}</div></div>
                    </div>
                    <div className="surface flex items-center gap-4 p-5">
                      <svg className="-rotate-90" width="82" height="82" viewBox="0 0 72 72" role="img" aria-label={`${copy("armAngle")}: ${session.armAngle} degrees`}>
                        <circle cx="36" cy="36" r="28" fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="7" />
                        <circle cx="36" cy="36" r="28" fill="none" stroke="#FFFEF2" strokeWidth="7" strokeLinecap="round" strokeDasharray={`${(session.armAngle / 90) * 176} 176`} />
                      </svg>
                      <div><div className="metric-label">{copy("armAngle")}</div><div className="metric-value">{session.armAngle}°</div></div>
                    </div>
                    <button className="secondary-button w-full" type="button" onClick={finishSession}>{copy("endSession")} <ArrowRight className="rotate-90" size={18} /></button>
                  </aside>
                </div>
              </section>
            )}

            {screen === "summary" && session.summary && (
              <section className="flex flex-1 flex-col" aria-labelledby="summary-title">
                <ScreenHeading id="summary-title" eyebrow={`${modeName(mode, language)} · ${exerciseName(exercise, language)}`} title={copy("summaryTitle")} description={copy("summaryLead")} />
                <div className="summary-grid">
                  <div className="surface summary-card"><div className="metric-label">{copy("trueReps")}</div><div className="metric-value text-[#79ba94]">{session.summary.trueReps}</div></div>
                  <div className="surface summary-card"><div className="metric-label">{copy("blockedReps")}</div><div className="metric-value text-[#e5908d]">{session.summary.blockedReps}</div></div>
                  <div className="surface summary-card"><div className="metric-label">{copy("formScore")}</div><div className="metric-value">{session.summary.formScore}<span className="text-xl text-[#bac4cc]">%</span></div></div>
                  <div className="surface summary-card"><div className="metric-label">{copy("bestAngle")}</div><div className="metric-value">{session.summary.maxPainFreeAngle}°</div></div>
                </div>
                <div className="section-gap"><LeanChart values={session.leanHistory} label={copy("lean")} /></div>
                <div className="safety-note mt-5"><ShieldCheck size={20} className="mt-0.5 shrink-0 text-[#FFFEF2]" /><span>{copy("trainingAid")}. {copy("noSavedVideo")}</span></div>
                <div className="step-footer print:hidden"><span className="quiet text-sm">{new Date(session.summary.startedAt).toLocaleString(language === "ta" ? "ta-IN" : "en-IN")}</span><div className="button-row"><button className="secondary-button" type="button" onClick={() => void downloadPdf()} disabled={creatingReport}><DownloadSimple size={19} /> {creatingReport ? (language === "ta" ? "தயாராகிறது…" : "Preparing…") : copy("downloadReport")}</button><button className="primary-button" type="button" onClick={() => { session.resetSession(); setScreen("setup"); }}>{copy("newSession")} <ArrowRight size={19} /></button></div></div>
              </section>
            )}

            {screen === "summary" && !session.summary && (
              <section className="flex flex-1 flex-col justify-center"><ScreenHeading id="summary-title" title={copy("historyTitle")} description={copy("noHistory")} /><button className="primary-button w-fit" type="button" onClick={() => setScreen("setup")}>{copy("start")} <ArrowRight size={18} /></button></section>
            )}

            {screen === "history" && (
              <section className="flex flex-1 flex-col" aria-labelledby="history-title">
                <ScreenHeading id="history-title" eyebrow={copy("navHistory")} title={copy("historyTitle")} description={copy("historyLead")} />
                {session.history.length ? (
                  <div className="surface overflow-hidden">
                    <div className="history-row text-xs font-extrabold uppercase tracking-wider text-[#91a3b2]"><span>{copy("date")}</span><span>{copy("trueReps")}</span><span>{copy("blockedReps")}</span><span>{copy("formScore")}</span></div>
                    {session.history.map((item) => (
                      <div key={item.id} className="history-row">
                        <div className="min-w-0"><div className="font-bold">{new Date(item.startedAt).toLocaleDateString(language === "ta" ? "ta-IN" : "en-IN")}</div><div className="mt-1 truncate text-xs text-[#bac4cc]">{modeName(item.mode, language)} · {exerciseName(item.exercise, language)}</div></div>
                        <strong className="text-[#79ba94]">{item.trueReps}</strong><strong className="text-[#e5908d]">{item.blockedReps}</strong><strong>{item.formScore}%</strong>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="surface history-empty">
                    <div className="choice-icon size-12"><ClockCounterClockwise size={23} /></div>
                    <div className="history-empty-copy"><h2>{copy("noHistory")}</h2><p>{copy("historyLead")}</p></div>
                    <button className="primary-button" type="button" onClick={() => setScreen("setup")}>{copy("start")} <ArrowRight size={19} /></button>
                  </div>
                )}
              </section>
            )}
          </motion.div>
        </main>
      </div>
      <MobileNavigation active={activeNavigation} language={language} onNavigate={navigate} />
    </div>
  );
}

export default function App() {
  const [language, setLanguage] = useState<Language>("en");
  if (window.location.pathname === "/collector") return <Collector />;
  return (
    <AuthGate language={language} onLanguageChange={setLanguage}>
      <NeuroAlignExperience language={language} setLanguage={setLanguage} />
    </AuthGate>
  );
}
