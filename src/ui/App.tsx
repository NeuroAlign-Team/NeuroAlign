import { lazy, Suspense, useEffect, useMemo, useState, type ComponentType, type KeyboardEvent, type ReactNode, type Ref } from "react";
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
  type IconProps,
} from "@phosphor-icons/react";
import AuthGate, { useAccountActions } from "@/ui/AuthGate";
import { useSession, type Exercise, type Light, type Mode, type Side } from "@/ui/hooks/useSession";
import type { MessageKey as CoreMessageKey } from "@/types";
import { t, type Language, type MessageKey as UiMessageKey } from "@/ui/i18n";
import { unlockAudio } from "@/ui/audio";
import "../styles/globals.css";

type Screen = "home" | "setup" | "placement" | "calibration" | "exercise" | "summary" | "history";
type NavigationValue = "home" | "train" | "history" | "report";
type NavigationTab = { label: string; value: NavigationValue; icon: ComponentType<IconProps> };

const Collector = lazy(() => import("@/pages/Collector"));

function navigationItems(language: Language): NavigationTab[] {
  return [
    { label: t(language, "navHome"), value: "home", icon: House },
    { label: t(language, "navTrain"), value: "train", icon: Barbell },
    { label: t(language, "navHistory"), value: "history", icon: ClockCounterClockwise },
    { label: t(language, "navReport"), value: "report", icon: ChartBar },
  ];
}

function NavigationTabs({
  tabs,
  activeTab,
  onTabChange,
  ariaLabel,
  className = "",
}: {
  tabs: NavigationTab[];
  activeTab: NavigationValue;
  onTabChange: (value: string) => void;
  ariaLabel: string;
  className?: string;
}) {
  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const direction = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!direction) return;
    event.preventDefault();
    const next = (index + direction + tabs.length) % tabs.length;
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("[role='tab']")[next]?.focus();
    onTabChange(tabs[next].value);
  }

  return (
    <div className={`navigation-tabs ${className}`} role="tablist" aria-label={ariaLabel}>
      {tabs.map(({ label, value, icon: Icon }, index) => {
        const selected = activeTab === value;
        return (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-label={label}
            tabIndex={selected ? 0 : -1}
            className="navigation-tab"
            onClick={() => onTabChange(value)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            <Icon size={19} aria-hidden="true" />
            <span className="navigation-tab-label">{label}</span>
          </button>
        );
      })}
    </div>
  );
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
    <ol className="setup-step-track" aria-label={t(language, "setupProgress")}>
      {labels.flatMap((label, index) => [
        <li key={label} className="setup-step-item" data-state={index < current ? "complete" : index === current ? "current" : "upcoming"}>
          <span className="setup-step-indicator" aria-current={index === current ? "step" : undefined}>
            {index < current ? <Check size={16} weight="bold" /> : index + 1}
          </span>
          <span className="setup-step-label">{t(language, label)}</span>
        </li>,
        ...(index < labels.length - 1 ? [
          <li key={`${label}-connector`} className="setup-step-connector" aria-hidden="true">
            <span style={{ width: index < current ? "100%" : "0%" }} />
          </li>,
        ] : []),
      ])}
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
      <nav className="hidden xl:block" aria-label={`${t(language, "appName")} navigation`}>
        <NavigationTabs
          tabs={navigationItems(language)}
          activeTab={navigation}
          onTabChange={onNavigate}
          ariaLabel={`${t(language, "appName")} navigation`}
          className="desktop-nav"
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
      <NavigationTabs tabs={navigationItems(language)} activeTab={active} onTabChange={onNavigate} ariaLabel={`${t(language, "appName")} navigation`} />
    </nav>
  );
}

function ScreenHeading({
  eyebrow,
  title,
  description,
  id,
  className,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  id?: string;
  className?: string;
}) {
  return (
    <div className={`mb-7 ${className ?? ""}`}>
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

function CameraView({
  videoRef,
  light,
  cameraReady,
  language,
  showHud = true,
}: {
  videoRef: Ref<HTMLVideoElement>;
  light: Light;
  cameraReady: boolean;
  language: Language;
  showHud?: boolean;
}) {
  return (
    <div className="camera-panel" data-light={light}>
      {cameraReady ? (
        <video ref={videoRef} className="camera-video" playsInline muted aria-label="Mirrored camera preview" />
      ) : (
        <div className="camera-placeholder" aria-hidden="true">
          <div className="camera-viewfinder">
            <span className="viewfinder-corner" /><span className="viewfinder-corner" /><span className="viewfinder-corner" /><span className="viewfinder-corner" />
            <span className="viewfinder-focus"><i /><i /><i /><i /><b /></span>
          </div>
        </div>
      )}
      {showHud && <div className="camera-hud">
        <span className="pill"><span className="status-dot" /> {t(language, cameraReady ? "cameraOn" : "demoView")}</span>
        <span className="pill">{t(language, cameraReady ? (light === "red" ? "formCheck" : light === "yellow" ? "adjust" : "readyStatus") : "cameraOff")}</span>
      </div>}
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
          <div className="screen-transition flex min-h-full flex-1 flex-col">
            {screen === "home" && (
              <section className="hero-grid" aria-labelledby="welcome-title">
                <div className="hero-copy">
                  <div className="eyebrow">{copy("homeTag")}</div>
                  <h1 className="hero-title" id="welcome-title">{language === "en" ? <>Practice your<br /><em>arm raise at home.</em></> : copy("homeTitle")}</h1>
                  <p className="hero-lede">{copy("homeLead")}</p>
                  <div className="button-row">
                    <button className="primary-button hero-start" type="button" onClick={beginSetup}>{copy("startSession")} <ArrowRight size={20} weight="bold" /></button>
                  </div>
                </div>
                <aside className="hero-motion" aria-label={copy("movementCycleTitle")}>
                  <div className="hero-cycle-heading">
                    <span className="hero-cycle-kicker">{copy("movementCycleTitle")}</span>
                    <span className="hero-cycle-count">{copy("movementCycleCount")}</span>
                  </div>
                  <figure className="hero-cycle-figure">
                    <svg className="hero-cycle-dial" viewBox="0 0 440 440" role="img" aria-label={`${copy("cycleLift")}, ${copy("cyclePause")}, ${copy("cycleReturn")}`}>
                      <defs>
                        <radialGradient id="cycle-center-glow"><stop stopColor="#5bc7f4" stopOpacity=".13" /><stop offset="1" stopColor="#5bc7f4" stopOpacity="0" /></radialGradient>
                        <path id="cycle-label-lift" d="M 164.4 12.3 A 215 215 0 0 1 427.7 164.4" />
                        <path id="cycle-label-pause" d="M 427.7 275.6 A 215 215 0 0 1 164.4 427.7" />
                        <path id="cycle-label-return" d="M 68 68 A 215 215 0 0 0 68 372" />
                      </defs>
                      <circle className="cycle-halo" cx="220" cy="220" r="202" />
                      <circle className="cycle-track" cx="220" cy="220" r="165" />
                      {Array.from({ length: 60 }, (_, tick) => {
                        const angle = (tick * 6 - 90) * Math.PI / 180;
                        const major = tick % 5 === 0;
                        const inner = major ? 184 : 188;
                        const outer = 194;
                        const x1 = 220 + Math.cos(angle) * inner;
                        const y1 = 220 + Math.sin(angle) * inner;
                        const x2 = 220 + Math.cos(angle) * outer;
                        const y2 = 220 + Math.sin(angle) * outer;
                        return <line key={tick} className={major ? "cycle-tick cycle-tick-major" : "cycle-tick"} x1={x1} y1={y1} x2={x2} y2={y2} />;
                      })}
                      <circle className="cycle-segment cycle-segment-lift" cx="220" cy="220" r="165" pathLength="100" />
                      <circle className="cycle-segment cycle-segment-pause" cx="220" cy="220" r="165" pathLength="100" />
                      <circle className="cycle-segment cycle-segment-return" cx="220" cy="220" r="165" pathLength="100" />
                      <g className="cycle-orbit-marker"><circle cx="220" cy="55" r="5" /></g>
                      <circle className="cycle-center-glow" cx="220" cy="220" r="116" fill="url(#cycle-center-glow)" />
                      <circle className="cycle-center" cx="220" cy="220" r="78" />
                      <text className="cycle-center-phase cycle-phase-lift" x="220" y="220" dominantBaseline="central">{copy("cycleLift")}</text>
                      <text className="cycle-center-phase cycle-phase-pause" x="220" y="220" dominantBaseline="central">{copy("cyclePause")}</text>
                      <text className="cycle-center-phase cycle-phase-return" x="220" y="220" dominantBaseline="central">{copy("cycleReturn")}</text>
                      <text className="cycle-phase cycle-phase-lift"><textPath href="#cycle-label-lift" startOffset="50%" textAnchor="middle">{copy("cycleLift")}</textPath></text>
                      <text className="cycle-phase cycle-phase-pause"><textPath href="#cycle-label-pause" startOffset="50%" textAnchor="middle">{copy("cyclePause")}</textPath></text>
                      <text className="cycle-phase cycle-phase-return"><textPath href="#cycle-label-return" startOffset="50%" textAnchor="middle">{copy("cycleReturn")}</textPath></text>
                    </svg>
                  </figure>
                </aside>
              </section>
            )}

            {screen === "setup" && (
              <section className="setup-screen flex flex-1 flex-col" aria-labelledby="setup-title">
                <StepProgress current={0} language={language} />
                <ScreenHeading id="setup-title" eyebrow={copy("stroke")} title={copy("setUp")} description={copy("setUpLead")} className="setup-screen-heading" />
                <div className="setup-layout">
                  <div className="setup-options">
                    <div className="practice-context">
                      <span className="choice-icon" aria-hidden="true"><Armchair size={22} /></span>
                      <div><strong>{copy("strokeDetail")}</strong><p>{copy("practiceContext")}</p></div>
                    </div>
                    <div className="setup-exercise">
                      <div className="eyebrow">{copy("exercise")}</div>
                      <div className="content-grid setup-exercise-grid grid-cols-1 sm:grid-cols-2">
                        <SetupCard pressed={exercise === "front_raise"} icon={<ArrowRight className="-rotate-45" size={22} />} title={copy("frontRaise")} detail={copy("frontRaiseDetail")} onClick={() => setExercise("front_raise")} />
                        <SetupCard pressed={exercise === "side_raise"} icon={<ArrowRight size={22} />} title={copy("sideRaise")} detail={copy("sideRaiseDetail")} onClick={() => setExercise("side_raise")} />
                      </div>
                    </div>
                    <div className="setup-side">
                      <div className="eyebrow">{copy("weakArm")}</div>
                      <div className="arm-selector" role="group" aria-label={copy("weakArm")}>
                        <button className="arm-selector-option" aria-pressed={side === "left"} type="button" onClick={() => setSide("left")}>{copy("left")}</button>
                        <button className="arm-selector-option" aria-pressed={side === "right"} type="button" onClick={() => setSide("right")}>{copy("right")}</button>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="step-footer"><button className="quiet-button" type="button" onClick={() => setScreen("home")}><ArrowLeft size={18} /> {copy("navHome")}</button><div className="button-row"><button className="primary-button" type="button" onClick={() => setScreen("placement")}>{copy("continue")} <ArrowRight size={19} weight="bold" /></button></div></div>
              </section>
            )}

            {screen === "placement" && (
              <section className="placement-screen flex flex-1 flex-col" aria-labelledby="placement-title">
                <StepProgress current={1} language={language} />
                <div className="placement-heading-row">
                  <ScreenHeading id="placement-title" eyebrow={`${modeName(mode, language)} · ${exerciseName(exercise, language)}`} title={copy("placement")} description={copy("placementLead")} className="placement-heading" />
                  <div className="placement-edition" aria-label="Step 2 of 3"><span>02</span><i /><span>03</span></div>
                </div>
                <div className="placement-layout">
                  <div className="placement-stage">
                    <div className="placement-stage-heading"><span className="placement-stage-label">{copy("cameraPreview")}</span><span className="placement-stage-status"><i />{copy(session.cameraStatus === "ready" ? "cameraReady" : "cameraOff")}</span></div>
                    <CameraView videoRef={session.attachVideo} light="green" cameraReady={session.cameraStatus === "ready"} language={language} showHud={false} />
                    <p className="permission-notice"><ShieldCheck size={18} className="shrink-0" />{copy("cameraPermission")}</p>
                    {session.cameraStatus === "denied" || session.cameraStatus === "missing" || session.cameraStatus === "error" ? (
                      <div role="alert" className="mt-4 flex items-start gap-2 rounded-2xl border border-[#e5908d]/25 bg-[#e5908d]/[.07] p-4 text-sm text-[#f2d2ce]"><WarningCircle size={20} className="mt-0.5 shrink-0" />{copy(session.cameraError)}</div>
                    ) : null}
                  </div>
                  <ol className="placement-guide" aria-label={copy("placementLead")}>
                    <li><span className="placement-guide-index">01</span><span className="choice-icon"><Ruler size={22} /></span><span className="placement-guide-copy"><strong>{copy("distance")}</strong></span></li>
                    <li><span className="placement-guide-index">02</span><span className="choice-icon"><VideoCamera size={22} /></span><span className="placement-guide-copy"><strong>{copy("fullView")}</strong></span></li>
                    <li><span className="placement-guide-index">03</span><span className="choice-icon"><Sun size={22} /></span><span className="placement-guide-copy"><strong>{copy("lighting")}</strong></span></li>
                  </ol>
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
              <section className="calibration-screen flex flex-1 flex-col" aria-labelledby="calibration-title">
                <StepProgress current={2} language={language} />
                <div className="calibration-layout">
                  <div className="calibration-copy">
                    <div className="eyebrow">{copy("calibration")}</div>
                    <h1 className="screen-heading" id="calibration-title">{calibrationReady ? copy("calibrationReady") : copy("holdStill")}</h1>
                    <p className="screen-description">{copy("calibrationLead")}</p>
                    <div className="calibration-readout">
                      <div className="calibration-orbit" role="progressbar" aria-label={copy("calibrationProgress")} aria-valuenow={calibrationProgress} aria-valuemin={0} aria-valuemax={100} style={{ background: `conic-gradient(var(--green) ${calibrationProgress}%, rgba(255,254,242,.12) 0)` }}>
                        <div className="calibration-orbit-core"><strong>{calibrationReady ? "✓" : `${Math.ceil((100 - calibrationProgress) * 0.03)}s`}</strong><span>{copy("calibrationTimerLabel")}</span></div>
                      </div>
                      <div className="calibration-readout-copy"><span className="calibration-status"><i className={session.cameraStatus === "ready" ? "is-ready" : "is-demo"} />{session.cameraStatus === "ready" ? copy("cameraReady") : copy("demoSession")}</span><p>{copy("calibrationProgress")}</p></div>
                    </div>
                  </div>
                  <div className="calibration-stage">
                    <div className="calibration-stage-heading"><span>{copy("cameraPreview")}</span><span className="calibration-stage-index">02<span>/</span>03</span></div>
                    <div className="calibration-preview">
                      <CameraView videoRef={session.attachVideo} light="green" cameraReady={session.cameraStatus === "ready"} language={language} showHud={false} />
                    </div>
                    <div className="calibration-stage-footer"><span className="calibration-stage-dot" /><span>{copy("calibration")}</span><span className="calibration-stage-line" /><span>{copy("cameraReady")}</span></div>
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
          </div>
        </main>
      </div>
      <MobileNavigation active={activeNavigation} language={language} onNavigate={navigate} />
    </div>
  );
}

export default function App() {
  const [language, setLanguage] = useState<Language>("en");
  if (window.location.pathname === "/collector") {
    return (
      <Suspense fallback={<main className="grid min-h-screen place-items-center p-6 text-[#FFFEF2]">Loading collector…</main>}>
        <Collector />
      </Suspense>
    );
  }
  return (
    <AuthGate language={language} onLanguageChange={setLanguage}>
      <NeuroAlignExperience language={language} setLanguage={setLanguage} />
    </AuthGate>
  );
}
