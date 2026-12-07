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
  PersonSimple,
  Play,
  ShieldCheck,
  Sun,
  VideoCamera,
  WarningCircle,
  ChartBar,
  Ruler,
} from "@phosphor-icons/react";
import Collector from "@/pages/Collector";
import AuthGate from "@/ui/AuthGate";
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
              index <= current ? "border-[#34e0c9]/50 bg-[#34e0c9]/15 text-[#a4f4e9]" : "border-white/10 bg-white/[.025] text-[#74747d]"
            }`}
            aria-current={index === current ? "step" : undefined}
          >
            {index < current ? <Check size={16} weight="bold" /> : index + 1}
          </span>
          <span className={`hidden truncate text-xs font-bold sm:block ${index <= current ? "text-[#c8d5d3]" : "text-[#74747d]"}`}>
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
  return (
    <header className="app-header">
      <div className="brand" aria-label={t(language, "appName")}>
        <div className="brand-mark" aria-hidden="true"><PersonSimple size={25} weight="duotone" /></div>
        <div>
          <div className="brand-name">{t(language, "appName")}</div>
          <div className="brand-subtitle">{t(language, "tagline")}</div>
        </div>
      </div>
      <nav className="hidden md:block" aria-label={`${t(language, "appName")} navigation`}>
        <ExpandingTabs
          tabs={navigationItems(language)}
          activeTab={navigation}
          onTabChange={onNavigate}
          ariaLabel={`${t(language, "appName")} navigation`}
          className="desktop-nav"
        />
      </nav>
      <div className="header-actions">
        <span className="pill"><span className="status-dot" /> {t(language, "trainingAid")}</span>
        <LanguageSwitch language={language} onChange={onLanguageChange} />
      </div>
    </header>
  );
}

function MobileNavigation({ active, language, onNavigate }: { active: NavigationValue; language: Language; onNavigate: (value: string) => void }) {
  return (
    <nav className="mobile-nav" aria-label={`${t(language, "appName")} navigation`}>
      <ExpandingTabs tabs={navigationItems(language)} activeTab={active} onTabChange={onNavigate} ariaLabel={`${t(language, "appName")} navigation`} />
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
      <span className="min-w-0"><span className="choice-title">{title}</span><span className="choice-detail">{detail}</span></span>
      {pressed && <CheckCircle className="ml-auto shrink-0 text-[#34e0c9]" size={22} weight="fill" aria-hidden="true" />}
    </button>
  );
}

function CameraView({
  videoRef,
  light,
  cameraReady,
  language,
  compact = false,
}: {
  videoRef: Ref<HTMLVideoElement>;
  light: Light;
  cameraReady: boolean;
  language: Language;
  compact?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    canvas.width = 640;
    canvas.height = 400;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = "#70edda";
    context.fillStyle = "#70edda";
    context.lineWidth = 4;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.globalAlpha = 0.75;
    const bones: [number, number, number, number][] = [
      [320, 137, 320, 242], [320, 164, 240, 169], [320, 164, 400, 169],
      [240, 169, 190, 244], [400, 169, 450, 244], [320, 242, 272, 343], [320, 242, 368, 343],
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
          <PersonSimple size={compact ? 90 : 122} weight="thin" />
          <span className="sr-only">Demo posture outline</span>
        </div>
      )}
      <canvas ref={canvasRef} className="skeleton-overlay" aria-hidden="true" />
      <div className="camera-hud">
        <span className="pill"><span className="status-dot" /> {t(language, cameraReady ? "cameraOn" : "demoView")}</span>
        <span className="pill">{t(language, light === "red" ? "formCheck" : light === "yellow" ? "adjust" : "readyStatus")}</span>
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
        <polyline points={points} fill="none" stroke="#34e0c9" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

function NeuroAlignExperience({ language, setLanguage }: { language: Language; setLanguage: (language: Language) => void }) {
  const [screen, setScreen] = useState<Screen>("home");
  const [mode, setMode] = useState<Mode>("stroke");
  const [exercise, setExercise] = useState<Exercise>("front_raise");
  const [side, setSide] = useState<Side>("right");
  const [calibrationProgress, setCalibrationProgress] = useState(0);
  const [calibrationReady, setCalibrationReady] = useState(false);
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

  function downloadPdf() {
    window.print();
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
                  <h1 className="hero-title" id="welcome-title">{language === "en" ? <>Every rep,<br /><em>done right.</em></> : copy("tagline")}</h1>
                  <p className="hero-lede">{copy("homeLead")}</p>
                  <div className="button-row">
                    <button className="primary-button" type="button" onClick={beginSetup}>{copy("start")} <ArrowRight size={20} weight="bold" /></button>
                    <span className="pill"><ShieldCheck size={17} /> {copy("trainingAid")}</span>
                  </div>
                  <div className="safety-note mt-7"><WarningCircle size={21} className="mt-0.5 shrink-0 text-[#f1bc3b]" /><span><strong>{copy("safetyTitle")}</strong><br />{copy("safetyCopy")}</span></div>
                </div>
                <div className="hero-art" aria-hidden="true">
                  <div className="orbit"><div className="hero-person"><PersonSimple size={86} weight="thin" /></div></div>
                </div>
              </section>
            )}

            {screen === "setup" && (
              <section className="flex flex-1 flex-col" aria-labelledby="setup-title">
                <StepProgress current={0} language={language} />
                <ScreenHeading id="setup-title" eyebrow={copy("mode")} title={copy("setUp")} description={copy("setUpLead")} />
                <div className="content-grid grid-cols-1 sm:grid-cols-3">
                  <SetupCard pressed={mode === "stroke"} icon={<Armchair size={22} />} title={copy("stroke")} detail={copy("strokeDetail")} onClick={() => setMode("stroke")} />
                  <SetupCard pressed={mode === "frozen"} icon={<PersonSimple size={22} />} title={copy("shoulder")} detail={copy("shoulderDetail")} onClick={() => setMode("frozen")} />
                  <SetupCard pressed={mode === "gym"} icon={<Barbell size={22} />} title={copy("gym")} detail={copy("gymDetail")} onClick={() => setMode("gym")} />
                </div>
                <div className="section-gap grid gap-7 md:grid-cols-[1fr_1fr]">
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
                    <div className="mt-5"><div className="eyebrow">{copy("voice")}</div><LanguageSwitch language={language} onChange={setLanguage} /></div>
                  </div>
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
                    <CameraView videoRef={session.attachVideo} light="green" cameraReady={session.cameraStatus === "ready"} language={language} compact />
                    <p className="permission-notice mt-3"><ShieldCheck size={19} className="shrink-0 text-[#34e0c9]" />{copy("cameraPermission")}</p>
                    {session.cameraStatus === "denied" || session.cameraStatus === "missing" || session.cameraStatus === "error" ? (
                      <div role="alert" className="mt-4 flex items-start gap-2 rounded-2xl border border-[#f06d73]/25 bg-[#f06d73]/[.07] p-4 text-sm text-[#ffc4c4]"><WarningCircle size={20} className="mt-0.5 shrink-0" />{copy(session.cameraError)}</div>
                    ) : null}
                  </div>
                </div>
                <div className="step-footer">
                  <button className="quiet-button" type="button" onClick={() => { session.stopCamera(); setScreen("setup"); }}><ArrowLeft size={18} /> {copy("setup")}</button>
                  <div className="button-row">
                    {session.cameraStatus === "idle" || session.cameraStatus === "denied" || session.cameraStatus === "missing" || session.cameraStatus === "error" ? (
                      <button className="secondary-button" type="button" onClick={() => void session.startCamera()}>
                        <VideoCamera size={19} /> {copy("enableCamera")}
                      </button>
                    ) : null}
                    <button className="primary-button" type="button" onClick={() => setScreen("calibration")} disabled={session.cameraStatus === "requesting"}>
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
                      <span className="pill"><span className={`status-dot ${session.cameraStatus !== "ready" ? "!bg-[#f1bc3b] !text-[#f1bc3b]" : ""}`} />{session.cameraStatus === "ready" ? copy("cameraReady") : copy("demoSession")}</span>
                    </div>
                  </div>
                  <div className="surface flex flex-col items-center justify-center gap-7 p-7 sm:p-10">
                    <div className="relative grid size-56 place-items-center rounded-full" style={{ background: `conic-gradient(var(--teal) ${calibrationProgress * 3.6}deg, rgba(255,255,255,.08) 0deg)` }}>
                      <div className="grid size-[calc(100%-12px)] place-items-center rounded-full bg-[#151517] text-center shadow-[inset_0_3px_14px_rgba(0,0,0,.55)]">
                        <div><div className="tabular text-5xl font-extrabold tracking-[-.06em]">{calibrationReady ? <Check size={46} className="mx-auto text-[#34e0c9]" weight="bold" /> : (3 - Math.floor((calibrationProgress / 100) * 3))}</div><div className="mt-2 text-sm font-bold text-[#a3a3ab]">{calibrationReady ? copy("cameraReady") : `${Math.ceil((100 - calibrationProgress) * 0.03)}s`}</div></div>
                      </div>
                    </div>
                    <CameraView videoRef={session.attachVideo} light="green" cameraReady={session.cameraStatus === "ready"} language={language} compact />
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
                        {session.light === "green" ? <CheckCircle size={23} weight="fill" className="text-[#31c48d]" /> : <WarningCircle size={23} weight="fill" className={session.light === "red" ? "text-[#f06d73]" : "text-[#f1bc3b]"} />}
                      </span>
                      <div><div className="font-extrabold">{copy(feedbackCopyKey[session.message])}</div><div className="mt-1 text-xs text-[#a3a3ab]">{copy("ruleCheck")} · {session.light.toUpperCase()}</div></div>
                      <span className="ml-auto pill">{copy("mlCheck")} · —</span>
                    </div>
                  </div>
                  <aside className="training-sidebar" aria-label="Session feedback">
                    <div className="metric-grid">
                      <div className="metric-card"><div className="metric-label">{copy("trueReps")}</div><div className="metric-value text-[#31c48d]">{session.trueReps}</div></div>
                      <div className="metric-card"><div className="metric-label">{copy("blockedReps")}</div><div className="metric-value text-[#f06d73]">{session.blockedReps}</div></div>
                    </div>
                    <div className="surface flex items-center gap-4 p-5">
                      <svg className="-rotate-90" width="82" height="82" viewBox="0 0 72 72" role="img" aria-label={`${copy("armAngle")}: ${session.armAngle} degrees`}>
                        <circle cx="36" cy="36" r="28" fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="7" />
                        <circle cx="36" cy="36" r="28" fill="none" stroke="#34e0c9" strokeWidth="7" strokeLinecap="round" strokeDasharray={`${(session.armAngle / 90) * 176} 176`} />
                      </svg>
                      <div><div className="metric-label">{copy("armAngle")}</div><div className="metric-value">{session.armAngle}°</div></div>
                    </div>
                    <div className="surface p-5">
                      <div className="mb-3 flex items-center justify-between"><strong>{copy("ruleCheck")}</strong><span className="pill"><span className="status-dot" /> {copy("active")}</span></div>
                      <p className="m-0 text-sm leading-relaxed text-[#a3a3ab]">{copy(feedbackCopyKey[session.message])}</p>
                      <div className="mt-4 border-t border-white/[.07] pt-4"><div className="mb-2 text-xs font-extrabold tracking-wider text-[#74747d]">{copy("mlCheck")}</div><span className="pill">{copy("comingSoon")}</span></div>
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
                  <div className="surface summary-card"><div className="metric-label">{copy("trueReps")}</div><div className="metric-value text-[#31c48d]">{session.summary.trueReps}</div></div>
                  <div className="surface summary-card"><div className="metric-label">{copy("blockedReps")}</div><div className="metric-value text-[#f06d73]">{session.summary.blockedReps}</div></div>
                  <div className="surface summary-card"><div className="metric-label">{copy("formScore")}</div><div className="metric-value">{session.summary.formScore}<span className="text-xl text-[#a3a3ab]">%</span></div></div>
                  <div className="surface summary-card"><div className="metric-label">{copy("bestAngle")}</div><div className="metric-value">{session.summary.maxPainFreeAngle}°</div></div>
                </div>
                <div className="section-gap"><LeanChart values={session.leanHistory} label={copy("lean")} /></div>
                <div className="safety-note mt-5"><ShieldCheck size={20} className="mt-0.5 shrink-0 text-[#34e0c9]" /><span>{copy("trainingAid")}. {copy("noSavedVideo")}</span></div>
                <div className="step-footer print:hidden"><span className="quiet text-sm">{new Date(session.summary.startedAt).toLocaleString(language === "ta" ? "ta-IN" : "en-IN")}</span><div className="button-row"><button className="secondary-button" type="button" onClick={downloadPdf}><DownloadSimple size={19} /> {copy("downloadReport")}</button><button className="primary-button" type="button" onClick={() => { session.resetSession(); setScreen("setup"); }}>{copy("newSession")} <ArrowRight size={19} /></button></div></div>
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
                    <div className="history-row text-xs font-extrabold uppercase tracking-wider text-[#74747d]"><span>{copy("date")}</span><span>{copy("trueReps")}</span><span>{copy("blockedReps")}</span><span>{copy("formScore")}</span></div>
                    {session.history.map((item) => (
                      <div key={item.id} className="history-row">
                        <div className="min-w-0"><div className="font-bold">{new Date(item.startedAt).toLocaleDateString(language === "ta" ? "ta-IN" : "en-IN")}</div><div className="mt-1 truncate text-xs text-[#a3a3ab]">{modeName(item.mode, language)} · {exerciseName(item.exercise, language)}</div></div>
                        <strong className="text-[#31c48d]">{item.trueReps}</strong><strong className="text-[#f06d73]">{item.blockedReps}</strong><strong>{item.formScore}%</strong>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="surface flex flex-1 flex-col items-center justify-center px-7 py-16 text-center">
                    <div className="choice-icon mb-5 size-14"><ClockCounterClockwise size={25} /></div>
                    <h2 className="m-0 text-xl font-extrabold">{copy("noHistory")}</h2>
                    <p className="screen-description mt-2">{copy("noSavedVideo")}</p>
                    <button className="primary-button mt-6" type="button" onClick={() => setScreen("setup")}>{copy("start")} <ArrowRight size={19} /></button>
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
