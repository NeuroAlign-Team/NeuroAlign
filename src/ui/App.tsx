import { useEffect, useMemo, useRef, useState, type ComponentType, type KeyboardEvent, type Ref } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CaretDown,
  Barbell,
  Check,
  CheckCircle,
  ClockCounterClockwise,
  DownloadSimple,
  Eye,
  EyeSlash,
  House,
  Play,
  VideoCamera,
  WarningCircle,
  ChartBar,
  SignOut,
  type IconProps,
} from "@phosphor-icons/react";
import AuthGate, { useAccountActions } from "@/ui/AuthGate";
import { supabase } from "@/lib/supabase";
import { useSession, type Exercise, type Light, type Mode, type Side } from "@/ui/hooks/useSession";
import type { MessageKey as CoreMessageKey } from "@/types";
import { loadPatientProfile, listSessionCheckins, savePatientProfile, saveSessionCheckin, type PatientCondition, type PatientProfile, type PatientReach, type SessionCheckin } from "@/storage/patient";
import { saveSession } from "@/storage/history";
import { t, type Language, type MessageKey as UiMessageKey } from "@/ui/i18n";
import { unlockAudio } from "@/ui/audio";
import "../styles/globals.css";

type Screen = "intake" | "home" | "setup" | "placement" | "calibration" | "exercise" | "summary" | "history";
type NavigationValue = "home" | "train" | "history" | "report";
type NavigationTab = { label: string; value: NavigationValue; icon: ComponentType<IconProps> };

const reachCeilings: Record<PatientReach, number> = { none: 0, waist: 45, chest: 75, shoulder: 100, above: 135 };

function patientMode(condition: PatientCondition): Mode {
  return condition === "frozen" ? "frozen" : "stroke";
}

function practiceLabel(mode: Mode, seated: boolean, language: Language) {
  const condition = mode === "frozen"
    ? (language === "ta" ? "தோள்பட்டை இறுக்கம்" : "Frozen shoulder")
    : (language === "ta" ? "பக்கவாதம்" : "Stroke");
  const position = language === "ta" ? (seated ? "அமர்ந்து" : "நின்று") : (seated ? "Seated" : "Standing");
  return `${condition} · ${position}`;
}

function patientStopReason(profile: PatientProfile | null, language: Language) {
  if (!profile) return "";
  if (profile.redFlags) return t(language, "intakeStopSymptoms");
  if (profile.therapistRestriction) return t(language, "intakeStopRestriction");
  if (profile.painToday >= 7) return t(language, "intakeStopPain");
  if (profile.condition === "fracture") return t(language, profile.clinicianCleared ? "intakeStopFracture" : "intakeStopClearance");
  if (profile.condition === "general") return t(language, "intakeStopUnsupported");
  if (profile.reach === "none") return t(language, "intakeStopReach");
  return "";
}

type SelectOption = { value: string; label: string };

function ThemeSelect({ value, options, onChange, ariaLabel, placeholder, required = false }: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  placeholder?: string;
  required?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = options[selectedIndex];

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  function focusOption(index: number) {
    setOpen(true);
    requestAnimationFrame(() => rootRef.current?.querySelectorAll<HTMLButtonElement>("[role='option']")[index]?.focus());
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const active = document.activeElement;
    const items = rootRef.current?.querySelectorAll<HTMLButtonElement>("[role='option']");
    const currentIndex = Array.from(items ?? []).indexOf(active as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const next = currentIndex >= 0
        ? (currentIndex + direction + options.length) % options.length
        : selectedIndex >= 0 ? selectedIndex : direction > 0 ? 0 : options.length - 1;
      focusOption(next);
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      focusOption(event.key === "Home" ? 0 : options.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      if (currentIndex >= 0) {
        event.preventDefault();
        onChange(options[currentIndex].value);
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
  }

  return (
    <div className="theme-select" ref={rootRef} onKeyDown={handleKeyDown}>
      <button ref={triggerRef} className="intake-control theme-select-trigger" type="button" role="combobox" aria-label={ariaLabel} aria-haspopup="listbox" aria-expanded={open} aria-controls={`${ariaLabel.replace(/\s+/g, "-")}-options`} aria-required={required} onClick={() => setOpen((current) => !current)}>
        <span className={!selected ? "theme-select-placeholder" : ""}>{selected?.label ?? placeholder}</span>
        <CaretDown className={open ? "theme-select-chevron is-open" : "theme-select-chevron"} size={16} aria-hidden="true" />
      </button>
      {open && <div className="theme-select-menu" id={`${ariaLabel.replace(/\s+/g, "-")}-options`} role="listbox" aria-label={ariaLabel}>
        {options.map((option) => <button key={option.value} className="theme-select-option" type="button" role="option" aria-selected={option.value === value} onClick={() => { onChange(option.value); setOpen(false); triggerRef.current?.focus(); }}>
          <span>{option.label}</span>{option.value === value && <Check size={16} weight="bold" aria-hidden="true" />}
        </button>)}
      </div>}
    </div>
  );
}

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
  lean_left: "leanLeft",
  lean_right: "leanRight",
  straighten_back: "straightenBack",
  lift_higher: "liftHigher",
  rep_counted: "goodForm",
  rep_blocked: "repBlocked",
  move_into_view: "moveIntoView",
};

const modelLabelCopy: Record<string, UiMessageKey> = {
  clean: "modelClean",
  lean: "modelLean",
  shrug: "modelShrug",
  combined: "modelCombined",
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
            <span style={{ width: index <= current ? "100%" : "0%" }} />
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

function ExerciseIllustration({ movement }: { movement: Exercise }) {
  return (
    <svg className={`exercise-illustration exercise-illustration-${movement}`} viewBox="0 0 280 185" aria-hidden="true">
      {movement === "front_raise" ? (
        <>
          <path className="exercise-drawing-muted" d="M82 70l7 54-3 42M82 70l4 2 7 52m-3 40 3-36m-5-4h50q3 0 3 3v2q0 2-3 2H90m44 0v35m-7-35v33" />
          <path className="exercise-drawing-body" d="M99 54c-4-5-5-15-2-22 3-8 11-11 18-10 6 1 9 6 9 11l2 4-2 2v5c0 3-3 4-6 4l-2 7m-17-1c-6 3-8 9-7 20l2 37q14 3 28 0l-1-37m-5-19c4 2 6 5 7 8m-17-3q12-1 25 2v12q-12 1-22-1" />
          <path className="exercise-drawing-muted" d="M155 118c4 2 5 6 5 12v29l8 1c3 1 4 3 4 5h-6" />
          <path className="exercise-drawing-body" d="M94 111c-2 8 1 13 9 13h38l3 9v26m-22-48 30 2c4 1 4 5 3 10l-1 36m-10 0v7h22c0-4-5-7-12-7" />
          <path className="exercise-angle-guide" d="M130 26v35h65" />
          <path className="exercise-angle-arc" d="M135 36a26 26 0 0 1 20 20" />
          <path className="exercise-arrow-head" d="M139 39l-4-3 4-3M152 52l3 4 3-4" />
          <text className="exercise-angle-label" x="154" y="38">90°</text>
          <path className="exercise-drawing-active" d="M131 63l47 1 7-2c2-1 3 1 2 2l9 1c2 0 2 3 0 3l-1 2c0 1-2 1-5 1h-12l-47 1" />
        </>
      ) : (
        <>
          <path className="exercise-drawing-muted" d="M90 124V68q0-6 6-6h36q6 0 6 6v56m-53 0h58v6H85Zm4 6v36m50-36v36m-44-36v31m38-31v31" />
          <path className="exercise-drawing-body" d="M114 21c-8 0-12 6-12 14 0 9 5 14 12 14s12-5 12-14c0-8-4-14-12-14Zm-12 12c-2 0-2 6 0 6m24-6c2 0 2 6 0 6m-17 9v7m10-7v7m-11 0q6 6 12 0m-12 0-16 4-7 16 9 4 3-7m23-17 16 4 10 1v12h-15m-34 0 1 40q16 3 32 0l1-40" />
          <path className="exercise-drawing-body" d="m87 76-5 21c-1 4 1 7 5 10l14 10c3 2 6 1 5-2l-10-10-6-9 4-17" />
          <path className="exercise-drawing-body" d="M98 112c-4 4-4 10-2 16l1 31m15-33v33m18-47c4 4 4 10 2 16l-1 31m-15-33v33m-2-45v12m-17 33c-3 2-4 5-3 7h17v-4l-2-3Zm34 0c3 2 4 5 3 7h-17v-4l2-3Z" />
          <path className="exercise-drawing-active" d="M146 61l39 1 5-2c2-1 3 1 2 2l8 1c2 0 2 3 0 3l-1 2c-1 1-3 1-6 1h-9l-38 1" />
          <path className="exercise-motion-arrow" d="M148 107a44 44 0 0 0 28-28" />
          <path className="exercise-arrow-head" d="M171 81l5-2 2 5" />
          <path className="exercise-motion-arrow" d="M151 117a55 55 0 0 0 35-35" />
          <path className="exercise-arrow-head" d="M181 84l5-2 2 5" />
        </>
      )}
    </svg>
  );
}

function ExerciseCard({
  pressed,
  movement,
  title,
  detail,
  disabled = false,
  onClick,
}: {
  pressed: boolean;
  movement: Exercise;
  title: string;
  detail: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button className="exercise-choice-card" type="button" aria-pressed={pressed} disabled={disabled} onClick={onClick}>
      {pressed && <Check className="exercise-selected-mark" size={20} weight="bold" aria-hidden="true" />}
      <span className="exercise-artwork">
        <ExerciseIllustration movement={movement} />
      </span>
      <span className="exercise-choice-footer">
        <span className="exercise-choice-copy">
          <span className="exercise-choice-title">{title}</span>
          <span className="exercise-choice-detail">{detail}</span>
        </span>
        {!pressed && <ArrowUpRight className="exercise-choice-arrow" size={18} weight="bold" aria-hidden="true" />}
      </span>
    </button>
  );
}

function ChecklistIllustration({ kind }: { kind: "distance" | "fullView" | "lighting" }) {
  return (
    <svg className={`placement-art placement-art-${kind}`} viewBox="0 0 64 56" aria-hidden="true">
      {kind === "distance" && (
        <>
          <path className="placement-art-muted" d="M20 39v6m-6 0 10 2 7-3-7-2Z" />
          <path className="placement-art-body" d="M14 14q0-3 3-2l9 3q2 1 2 4v21q0 2-3 1l-9-3q-2-1-2-4Z" />
          <path className="placement-art-muted" d="M16.5 16.5l9 3V37l-9-3Z" />
          <circle className="placement-art-accent-dot" cx="21" cy="16" r="1" />
          <path className="placement-art-guide" d="M28 21l30-7M28 33l30 11" />
          <path className="placement-art-muted" d="M56 16q3 13 0 26" />
          <text className="placement-art-label" x="31" y="30">1.5–2 m</text>
        </>
      )}
      {kind === "fullView" && (
        <>
          <path className="placement-art-accent" d="M12 17v-7q0-2 2-2h7m22 0h7q2 0 2 2v7M12 39v7q0 2 2 2h7m22 0h7q2 0 2-2v-7" />
          <path className="placement-art-fill" d="M32 14c-3 0-5 2.5-5 6s2 6 5 6 5-2.5 5-6-2-6-5-6Zm-2.5 11.5V28L22 30.5c-2 .7-3 2.5-3 5V43h26v-7.5c0-2.5-1-4.3-3-5L34.5 28v-2.5" />
          <path className="placement-art-body" d="M32 14c-3 0-5 2.5-5 6s2 6 5 6 5-2.5 5-6-2-6-5-6Zm-2.5 11.5V28L22 30.5c-2 .7-3 2.5-3 5V43m15.5-17.5V28l7.5 2.5c2 .7 3 2.5 3 5V43m-16-15q3 3 6 0M24 35v8.5h16V35" />
        </>
      )}
      {kind === "lighting" && (
        <>
          <defs>
            <linearGradient id="placement-lamp-beam" x1="33" y1="24" x2="55" y2="42" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#8ce0ff" stopOpacity=".4" />
              <stop offset="55%" stopColor="#FFFEF2" stopOpacity=".16" />
              <stop offset="100%" stopColor="#8ce0ff" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path fill="url(#placement-lamp-beam)" d="M29 28l11-6 18 16-18 10Z" />
          <path className="placement-art-guide" d="M35 28l11 12m-8-14 13 9" />
          <path className="placement-art-body" d="M14 48h16q2 0 1-2H15q-1 0-1 2Zm6-2-4-16 10-13m-1-1 4-3m-2 2c3-4 8-3 10 0l3 7-11 6-3-8Z" />
          <path className="placement-art-accent" d="M29 28l11-6" />
          <circle className="placement-art-accent-dot" cx="16" cy="30" r="1.6" />
          <circle className="placement-art-accent-dot" cx="26" cy="17" r="1.6" />
        </>
      )}
    </svg>
  );
}

function CameraView({
  videoRef,
  light,
  cameraReady,
  poseCanvasRef,
  poseOverlayEnabled,
  onTogglePoseOverlay,
  language,
  onSwitchCamera,
  cameraFacingMode,
  showHud = true,
  placeholder = "viewfinder",
}: {
  videoRef: Ref<HTMLVideoElement>;
  light: Light;
  cameraReady: boolean;
  poseCanvasRef: Ref<HTMLCanvasElement>;
  poseOverlayEnabled: boolean;
  onTogglePoseOverlay: () => void;
  language: Language;
  onSwitchCamera?: () => void;
  cameraFacingMode: "user" | "environment";
  showHud?: boolean;
  placeholder?: "viewfinder" | "camera";
}) {
  return (
    <div className="camera-panel" data-light={light} data-ready={cameraReady}>
      {cameraReady ? (
        <>
          <video ref={videoRef} className="camera-video" data-facing={cameraFacingMode} playsInline muted aria-label="Camera preview" />
          <canvas ref={poseCanvasRef} className="pose-overlay" data-visible={poseOverlayEnabled} aria-hidden="true" />
          {onSwitchCamera && <button type="button" className="camera-switch" onClick={onSwitchCamera} aria-label={t(language, "switchCamera")} title={t(language, "switchCamera")}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5M5.6 9A7 7 0 0 1 18 6l2 2M4 16l2 2a7 7 0 0 0 12.4-3" /></svg></button>}
          <button
            type="button"
            className="camera-pose-toggle"
            aria-pressed={poseOverlayEnabled}
            aria-label={t(language, poseOverlayEnabled ? "hidePoseGuide" : "showPoseGuide")}
            onClick={onTogglePoseOverlay}
          >
            {poseOverlayEnabled ? <EyeSlash size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
            <span>{t(language, poseOverlayEnabled ? "hidePoseGuide" : "showPoseGuide")}</span>
          </button>
        </>
      ) : placeholder === "camera" ? (
        <div className="camera-placeholder camera-placeholder-minimal" aria-hidden="true">
          <div className="camera-idle-frame">
            <VideoCamera className="camera-idle-icon" size={44} weight="regular" />
          </div>
        </div>
      ) : (
        <div className="camera-placeholder" aria-hidden="true">
          <div className="camera-viewfinder">
            <span className="viewfinder-corner" /><span className="viewfinder-corner" /><span className="viewfinder-corner" /><span className="viewfinder-corner" />
            <span className="viewfinder-focus"><i /><i /><i /><i /><b /></span>
          </div>
        </div>
      )}
      {showHud && <div className="camera-hud">
        <span className="pill"><span className="status-dot" /> {t(language, cameraReady ? "cameraOn" : "cameraOff")}</span>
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
  const [patientProfile, setPatientProfile] = useState<PatientProfile | null>(null);
  const [patientLoading, setPatientLoading] = useState(true);
  const [patientSaving, setPatientSaving] = useState(false);
  const [patientError, setPatientError] = useState("");
  const [condition, setCondition] = useState<PatientCondition | "">("");
  const [painToday, setPainToday] = useState(0);
  const [reach, setReach] = useState<PatientReach | "">("");
  const [seated, setSeated] = useState(true);
  const [restrictionAnswer, setRestrictionAnswer] = useState<"yes" | "no" | "">("");
  const [clinicianCleared, setClinicianCleared] = useState(false);
  const [redFlags, setRedFlags] = useState(false);
  const [intakeConsent, setIntakeConsent] = useState(false);
  const [checkinPain, setCheckinPain] = useState(0);
  const [checkinDifficulty, setCheckinDifficulty] = useState<number | "">("");
  const [checkins, setCheckins] = useState<SessionCheckin[]>([]);
  const [checkinSaved, setCheckinSaved] = useState(false);
  const [checkinError, setCheckinError] = useState(false);
  const [checkinRequired, setCheckinRequired] = useState(false);
  const [checkinSaving, setCheckinSaving] = useState(false);
  const [mode, setMode] = useState<Mode>("stroke");
  const [exercise, setExercise] = useState<Exercise>("front_raise");
  const [side, setSide] = useState<Side | "">("");
  const [creatingReport, setCreatingReport] = useState(false);
  const session = useSession({
    mode,
    exercise,
    side: side === "left" ? "left" : "right",
    language,
    maxTargetAngle: patientProfile ? reachCeilings[patientProfile.reach] : undefined,
    baselineAngle: patientProfile?.side === side ? patientProfile.baselineAngle : 0,
    patientProfile,
    checkins,
  });
  const copy = (key: UiMessageKey) => t(language, key);

  useEffect(() => {
    const plan = session.patientPlan;
    if (plan?.status === "ready" && !plan.exercises.includes(exercise)) setExercise(plan.exercises[0]);
  }, [exercise, session.patientPlan]);

  useEffect(() => {
    let cancelled = false;
    let generation = 0;
    let loadedUserId: string | null = null;
    const loadAccountData = async () => {
      const run = ++generation;
      setPatientLoading(true);
      setPatientProfile(null);
      setCheckins([]);
      setPatientError("");
      setCondition("");
      setPainToday(0);
      setReach("");
      setSeated(true);
      setRestrictionAnswer("");
      setClinicianCleared(false);
      setRedFlags(false);
      setIntakeConsent(false);
      setSide("");
      setMode("stroke");
      setExercise("front_raise");
      try {
        if (!supabase) throw new Error("Supabase is not configured.");
        const { data: { session: accountSession }, error: sessionError } = await supabase!.auth.getSession();
        if (sessionError) throw sessionError;
        const userId = accountSession?.user.id ?? null;
        if (cancelled || run !== generation) return;
        loadedUserId = userId;
        if (!userId) {
          setScreen("intake");
          setPatientLoading(false);
          return;
        }
        const saved = await loadPatientProfile();
        const savedCheckins = saved ? await listSessionCheckins() : [];
        if (cancelled || run !== generation) return;
        setPatientProfile(saved);
        setCheckins(savedCheckins);
        if (saved) {
          setCondition(saved.condition === "stroke" || saved.condition === "frozen" ? saved.condition : "");
          setPainToday(saved.painToday);
          setReach(saved.reach);
          setSeated(saved.seated);
          setRestrictionAnswer(saved.therapistRestriction ? "yes" : "no");
          setClinicianCleared(saved.clinicianCleared);
          setRedFlags(saved.redFlags);
          setIntakeConsent(saved.consent);
          setSide(saved.side);
          setMode(patientMode(saved.condition));
          if (saved.condition !== "stroke" && saved.condition !== "frozen") setScreen("intake");
          else if (saved.baselineAngle <= 0 || !saved.baselineRecordedAt) setScreen("placement");
          else setScreen("home");
        } else {
          setScreen("intake");
        }
        setPatientLoading(false);
      } catch (error) {
        console.error("Unable to load the patient profile", error);
        if (!cancelled && run === generation) {
          setPatientProfile(null);
          setCheckins([]);
          setPatientError(t(language, "intakeStorageError"));
          setScreen("intake");
          setPatientLoading(false);
        }
      }
    };
    void loadAccountData();
    const subscription = supabase?.auth.onAuthStateChange((event, authSession) => {
      const nextUserId = authSession?.user.id ?? null;
      if ((event === "SIGNED_IN" || event === "SIGNED_OUT") && nextUserId !== loadedUserId) {
        // Supabase auth callbacks must return before starting another Supabase request.
        window.setTimeout(() => { if (!cancelled) void loadAccountData(); }, 0);
      }
    }).data.subscription;
    return () => { cancelled = true; subscription?.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!patientProfile || !side || (patientProfile.baselineRecordedAt && patientProfile.side === side) || !session.reachReady || session.measuredReach <= 0) return;
    const baselineAngle = Math.min(session.measuredReach, reachCeilings[patientProfile.reach]);
    const nextProfile = { ...patientProfile, side, baselineAngle, baselineRecordedAt: Date.now() };
    setPatientProfile(nextProfile);
    void savePatientProfile(nextProfile).catch((error) => {
      console.error("Unable to save the reach baseline", error);
      setPatientError(t(language, "intakeStorageError"));
    });
  }, [patientProfile, session.measuredReach, session.reachReady, side]);

  async function submitIntake(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!intakeConsent || !condition || !side || !reach || !restrictionAnswer) return;
    setPatientSaving(true);
    setPatientError("");
    const needsNewBaseline = !patientProfile
      || patientProfile.condition !== condition
      || patientProfile.side !== side
      || patientProfile.seated !== seated
      || patientProfile.reach !== reach;
    const nextProfile: PatientProfile = {
      condition,
      side,
      painToday,
      reach,
      seated,
      therapistRestriction: restrictionAnswer === "yes",
      clinicianCleared,
      redFlags,
      consent: true,
      baselineAngle: needsNewBaseline ? 0 : (patientProfile?.baselineAngle ?? 0),
      baselineRecordedAt: needsNewBaseline ? null : (patientProfile?.baselineRecordedAt ?? null),
    };
    try {
      await savePatientProfile(nextProfile);
      setPatientProfile(nextProfile);
      setMode(patientMode(condition));
      const stopReason = patientStopReason(nextProfile, language);
      if (stopReason) {
        setScreen("intake");
      } else {
        void unlockAudio();
        setScreen(nextProfile.baselineAngle > 0 ? "home" : "placement");
      }
    } catch (error) {
      console.error("Unable to save the patient intake", error);
      setPatientError(t(language, "intakeStorageError"));
    } finally {
      setPatientSaving(false);
    }
  }

  async function saveCheckin() {
    if (!session.summary || checkinSaving || checkinDifficulty === "") return;
    setCheckinSaving(true);
    setCheckinError(false);
    setCheckinRequired(false);
    try {
      await saveSession(session.summary);
      const checkinSide = side || patientProfile?.side || "right";
      await saveSessionCheckin({
        sessionId: session.summary.id,
        side: checkinSide,
        seated: patientProfile?.seated ?? true,
        painAfter: checkinPain,
        difficulty: checkinDifficulty,
      });
      setCheckins((items) => [{ sessionId: session.summary!.id, side: checkinSide, seated: patientProfile?.seated ?? true, painAfter: checkinPain, difficulty: checkinDifficulty, createdAt: Date.now() }, ...items.filter((item) => item.sessionId !== session.summary!.id)]);
      setCheckinSaved(true);
    } catch (error) {
      console.error("Unable to save the session check-in", error);
      setCheckinError(true);
    } finally {
      setCheckinSaving(false);
    }
  }

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    if (screen !== "calibration") return;
    if (session.cameraStatus !== "ready") {
      setScreen("placement");
      return;
    }
    session.startCalibration();
  }, [screen, session.cameraStatus]);

  useEffect(() => {
    if (screen === "summary") session.stopCamera();
  }, [screen]);

  useEffect(() => {
    if (!session.doseComplete) return;
    setCheckinSaved(false);
    setCheckinError(false);
    setCheckinRequired(false);
    setCheckinPain(patientProfile?.painToday ?? 0);
    setCheckinDifficulty("");
    session.finishSession();
    setScreen("summary");
  }, [session.doseComplete]);

  const activeNavigation: NavigationValue = screen === "home"
    ? "home"
    : screen === "history"
      ? "history"
      : screen === "summary"
        ? "report"
        : "train";

  function navigate(value: string) {
    if (patientLoading) return;
    const next = value as NavigationValue;
    if (screen === "summary" && session.summary && !checkinSaved) {
      setCheckinRequired(true);
      return;
    }
    if (!patientProfile) {
      if (next === "home") setScreen("home");
      else if (next === "history") setScreen("history");
      else if (next === "report") setScreen("summary");
      else setScreen("intake");
      return;
    }
    if (next === "train" && patientStopReason(patientProfile, language)) { setScreen("intake"); return; }
    if (screen === "placement" || screen === "calibration") session.stopCamera();
    if (session.running) {
      finishSession();
      return;
    }
    if (next === "home") setScreen("home");
    if (next === "history") setScreen("history");
    if (next === "report") setScreen(session.summary ? "summary" : "history");
    if (next === "train") setScreen("setup");
  }

  function beginSetup() {
    if (patientLoading) return;
    if (screen === "summary" && session.summary && !checkinSaved) {
      setCheckinRequired(true);
      return;
    }
    if (!patientProfile || patientStopReason(patientProfile, language)) { setScreen("intake"); return; }
    void unlockAudio();
    setScreen("setup");
  }

  function finishSession() {
    setCheckinSaved(false);
    setCheckinError(false);
    setCheckinRequired(false);
    setCheckinPain(patientProfile?.painToday ?? 0);
    setCheckinDifficulty("");
    session.finishSession();
    setScreen("summary");
  }

  const stopReason = patientStopReason(patientProfile, language);
  const comparableSessions = session.history
    .filter((item) => item.mode === mode && item.exercise === exercise)
    .map((item) => ({ session: item, checkin: checkins.find((entry) => entry.sessionId === item.id && entry.side === (patientProfile?.side ?? (side || "right")) && entry.seated === (patientProfile?.seated ?? true)) }))
    .filter((entry): entry is { session: (typeof session.history)[number]; checkin: SessionCheckin } => Boolean(entry.checkin));
  let trendKey: UiMessageKey = "trendNeedMore";
  if (comparableSessions.length >= 4) {
    const recent = comparableSessions.slice(0, 2);
    const earlier = comparableSessions.slice(2, 4);
    const mean = (values: number[]) => values.reduce((total, value) => total + value, 0) / values.length;
    const recentPain = mean(recent.map(({ checkin }) => checkin.painAfter));
    const earlierPain = mean(earlier.map(({ checkin }) => checkin.painAfter));
    const recentDifficulty = mean(recent.map(({ checkin }) => checkin.difficulty));
    const earlierDifficulty = mean(earlier.map(({ checkin }) => checkin.difficulty));
    const recentForm = mean(recent.map(({ session: item }) => item.formScore));
    const earlierForm = mean(earlier.map(({ session: item }) => item.formScore));
    const recentAngle = mean(recent.map(({ session: item }) => item.maxPainFreeAngle));
    const earlierAngle = mean(earlier.map(({ session: item }) => item.maxPainFreeAngle));
    if (recentPain >= earlierPain + 1 || recentDifficulty >= earlierDifficulty + 1 || recentForm <= earlierForm - 10 || recentAngle <= earlierAngle - 15) trendKey = "trendHarder";
    else if (recentPain <= earlierPain - 1 || recentDifficulty <= earlierDifficulty - 1 || recentForm >= earlierForm + 10 || recentAngle >= earlierAngle + 15) trendKey = "trendImproving";
    else trendKey = "trendSteady";
  }

  async function downloadPdf() {
    if (!session.summary || creatingReport) return;
    setCreatingReport(true);
    try {
      const { buildReport } = await import("@/report/pdf");
      const blob = await buildReport(session.summary, {
        modeName: modeName(session.summary.mode, "en"),
        exerciseName: exerciseName(session.summary.exercise, "en"),
        side: side || patientProfile?.side || "right",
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

  async function downloadProgressPdf() {
    if (!patientProfile || creatingReport) return;
    setCreatingReport(true);
    try {
      const { buildProgressReport } = await import("@/report/pdf");
      const entries = comparableSessions.map(({ session: item, checkin }) => ({ session: item, checkin }));
      const trend = trendKey === "trendImproving" ? "improving"
        : trendKey === "trendHarder" ? "declining"
          : trendKey === "trendSteady" ? "steady" : "insufficient";
      const blob = await buildProgressReport({ profile: patientProfile, entries, plan: session.patientPlan, trend });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `neuroalign-progress-${new Date().toISOString().slice(0, 10)}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      console.error("Unable to create the progress report", error);
      window.alert("The progress summary could not be created. Please try again.");
    } finally {
      setCreatingReport(false);
    }
  }

  if (patientLoading) return <main className="app-shell" aria-busy="true" />;

  return (
    <div className="app-shell">
      <div className="app-frame">
        <Header language={language} onLanguageChange={setLanguage} navigation={activeNavigation} onNavigate={navigate} />
        <main className="screen-wrap" key={screen}>
          <div className="screen-transition flex min-h-full flex-1 flex-col">
            {screen === "intake" && (
              <section className="intake-screen" aria-labelledby="intake-title">
                <ScreenHeading id="intake-title" eyebrow={copy("trainingAid")} title={copy("intakeTitle")} description={copy("intakeLead")} />
                <form className="surface intake-form" onSubmit={(event) => void submitIntake(event)}>
                  <div className="intake-grid">
                    <label className="intake-field"><span>{copy("intakeCondition")}</span>
                      <ThemeSelect value={condition} ariaLabel={copy("intakeCondition")} placeholder={copy("chooseCondition")} required onChange={(value) => setCondition(value as PatientCondition | "")} options={[
                        { value: "stroke", label: copy("conditionStroke") }, { value: "frozen", label: copy("conditionFrozen") },
                      ]} />
                    </label>
                    <label className="intake-field"><span>{copy("weakArm")}</span>
                      <ThemeSelect value={side} ariaLabel={copy("weakArm")} placeholder={copy("chooseArm")} required onChange={(value) => setSide(value as Side)} options={[
                        { value: "left", label: copy("left") }, { value: "right", label: copy("right") },
                      ]} />
                    </label>
                    <label className="intake-field"><span>{copy("intakeReach")}</span>
                      <ThemeSelect value={reach} ariaLabel={copy("intakeReach")} placeholder={copy("chooseReach")} onChange={(value) => setReach(value as PatientReach)} options={[
                        { value: "none", label: copy("reachNone") }, { value: "waist", label: copy("reachWaist") }, { value: "chest", label: copy("reachChest") }, { value: "shoulder", label: copy("reachShoulder") }, { value: "above", label: copy("reachAbove") },
                      ]} />
                    </label>
                    <label className="intake-field"><span>{copy("intakePain")} · {painToday}/10</span>
                      <input className="intake-range" type="range" min="0" max="10" step="1" value={painToday} onChange={(event) => setPainToday(Number(event.target.value))} aria-label={copy("intakePain")} />
                      <span className="intake-range-labels"><span>0</span><span>10</span></span>
                    </label>
                    <label className="intake-field"><span>{copy("intakeRestriction")}</span>
                      <ThemeSelect value={restrictionAnswer} ariaLabel={copy("intakeRestriction")} placeholder={copy("chooseRestriction")} required onChange={(value) => setRestrictionAnswer(value as "yes" | "no")} options={[
                        { value: "no", label: copy("restrictionNo") }, { value: "yes", label: copy("restrictionYes") },
                      ]} />
                    </label>
                    <fieldset className="intake-field intake-position"><legend>{copy("intakePosition")}</legend>
                      <div className="intake-choice-row">
                        <button className="intake-choice" type="button" aria-pressed={seated} onClick={() => setSeated(true)}>{copy("positionSeated")}</button>
                        <button className="intake-choice" type="button" aria-pressed={!seated} onClick={() => setSeated(false)}>{copy("positionStanding")}</button>
                      </div>
                    </fieldset>
                  </div>
                  <div className="intake-checks">
                    <label className="intake-check-warning"><input type="checkbox" checked={redFlags} onChange={(event) => setRedFlags(event.target.checked)} /><span>{copy("intakeSymptoms")}</span></label>
                    <label><input type="checkbox" checked={intakeConsent} onChange={(event) => setIntakeConsent(event.target.checked)} required /><span>{copy("intakeConsent")}</span></label>
                  </div>
                  {stopReason && <p className="intake-stop" role="alert">{stopReason}</p>}
                  {patientError && <p className="intake-stop" role="alert">{patientError}</p>}
                  <div className="intake-actions">
                    <span className="quiet intake-disclaimer">{copy("reportNotice")}</span>
                    <button className="primary-button" type="submit" disabled={!intakeConsent || !condition || !side || !reach || !restrictionAnswer || patientSaving}>
                      {patientSaving ? copy("intakeSaving") : copy("intakeSave")} <ArrowRight size={19} weight="bold" />
                    </button>
                  </div>
                </form>
              </section>
            )}
            {screen === "home" && (
              <section className="hero-grid" aria-labelledby="welcome-title">
                <div className="hero-copy">
                  <div className="eyebrow">{copy("homeTag")}</div>
                  <h1 className="hero-title" id="welcome-title">{language === "en" ? <>Practice your<br /><em>arm raise at home.</em></> : copy("homeTitle")}</h1>
                  <p className="hero-lede">{copy("homeLead")}</p>
                  <div className="button-row">
                    <button className="primary-button hero-start" type="button" onClick={beginSetup}>{copy("startSession")} <ArrowRight size={20} weight="bold" /></button>
                  </div>
                  {patientProfile && <div className="surface home-baseline">
                    <div><span className="eyebrow">{copy("baselineTitle")}</span><strong>{patientProfile.baselineAngle}° · {patientProfile.side === "left" ? copy("left") : copy("right")} · {patientProfile.seated ? copy("positionSeated") : copy("positionStanding")}</strong><span>{copy("intakePain")}: {patientProfile.painToday}/10</span></div>
                    <button className="quiet-button" type="button" onClick={() => setScreen("intake")}>{copy("updateIntake")}</button>
                  </div>}
                  {stopReason && <p className="intake-stop" role="alert">{stopReason}</p>}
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
                <ScreenHeading id="setup-title" eyebrow={practiceLabel(mode, patientProfile?.seated ?? true, language)} title={copy("setUp")} description={copy("setUpLead")} className="setup-screen-heading" />
                <div className="setup-layout">
                  <div className="setup-options">
                    <div className="setup-side">
                      <div className="eyebrow">{copy("weakArm")}</div>
                      <div className="arm-selector" role="group" aria-label={copy("weakArm")}>
                        <button className="arm-selector-option" aria-pressed={side === "left"} type="button" onClick={() => setSide("left")}>{side === "left" && <Check size={18} weight="bold" aria-hidden="true" />}{copy("left")}</button>
                        <button className="arm-selector-option" aria-pressed={side === "right"} type="button" onClick={() => setSide("right")}>{side === "right" && <Check size={18} weight="bold" aria-hidden="true" />}{copy("right")}</button>
                      </div>
                    </div>
                    <div className="setup-exercise">
                      <div className="eyebrow">{copy("exercise")}</div>
                      <div className="content-grid setup-exercise-grid grid-cols-1 sm:grid-cols-2">
                        <ExerciseCard pressed={exercise === "front_raise"} movement="front_raise" title={copy("frontRaise")} detail={copy("frontRaiseDetail")} onClick={() => setExercise("front_raise")} />
                        <ExerciseCard pressed={exercise === "side_raise"} movement="side_raise" title={copy("sideRaise")} detail={session.patientPlan?.status === "ready" && !session.patientPlan.exercises.includes("side_raise") ? copy("planSideUnavailable") : copy("sideRaiseDetail")} disabled={session.patientPlan?.status === "ready" && !session.patientPlan.exercises.includes("side_raise")} onClick={() => setExercise("side_raise")} />
                      </div>
                    </div>
                  </div>
                  {session.patientPlan && <aside className="surface patient-plan-card" aria-live="polite">
                    <div className="patient-plan-heading"><span className="eyebrow">{copy("planTitle")}</span><span className={`patient-plan-status is-${session.patientPlan.status}`}>{copy(session.patientPlan.status === "ready" ? "planReady" : session.patientPlan.status === "assessment" ? "planNeedsAssessment" : "planPaused")}</span></div>
                    {session.patientPlan.status === "ready" ? <div className="patient-plan-details">
                      <strong>{copy("planLevel")} {session.patientPlan.level}</strong>
                      <span>{session.patientPlan.targetAngle}° · {session.patientPlan.reps} × {session.patientPlan.sets} · {session.patientPlan.restSeconds}s {copy("planRest")}</span>
                      <span>{copy(`planAdjustment${session.patientPlan.adjustment.charAt(0).toUpperCase()}${session.patientPlan.adjustment.slice(1)}` as UiMessageKey)}</span>
                    </div> : <p>{copy(session.patientPlan.status === "assessment" ? "planAssessmentHint" : "planPausedHint")}</p>}
                    <small>{copy("planDisclaimer")}</small>
                  </aside>}
                </div>
                <div className="step-footer"><button className="quiet-button" type="button" onClick={() => setScreen("home")}><ArrowLeft size={18} /> {copy("navHome")}</button><div className="button-row"><button className="primary-button" type="button" disabled={!session.patientPlan || session.patientPlan.status !== "ready" || !session.patientPlan.exercises.includes(exercise)} onClick={() => setScreen("placement")}>{copy("continue")} <ArrowRight size={19} weight="bold" /></button></div></div>
              </section>
            )}

            {screen === "placement" && (
              <section className="placement-screen flex flex-1 flex-col" aria-labelledby="placement-title">
                <StepProgress current={1} language={language} />
                <div className="placement-heading-row">
                  <ScreenHeading id="placement-title" eyebrow={`${modeName(mode, language)} — ${exerciseName(exercise, language)}`} title={copy("placement")} description={copy("placementLead")} className="placement-heading" />
                  <div className="placement-edition" aria-label="Step 2 of 3"><span>02</span><i /><span>03</span></div>
                </div>
                <div className="placement-layout">
                  <div className="placement-stage">
                    <div className="placement-stage-heading">
                      <span className="placement-stage-label">{copy("cameraPreview")}</span>
                      <span className="placement-stage-status" data-ready={session.cameraStatus === "ready"}><i className={session.cameraStatus === "ready" ? "is-ready" : ""} />{copy(session.cameraStatus === "ready" ? "cameraReady" : "cameraOff")}</span>
                    </div>
                    <CameraView videoRef={session.attachVideo} poseCanvasRef={session.attachPoseOverlay} poseOverlayEnabled={session.poseOverlayEnabled} onTogglePoseOverlay={session.togglePoseOverlay} onSwitchCamera={() => void session.switchCamera()} cameraFacingMode={session.cameraFacingMode} light="green" cameraReady={session.cameraStatus === "ready"} language={language} showHud={false} placeholder="camera" />
                    {session.cameraStatus === "denied" || session.cameraStatus === "missing" || session.cameraStatus === "error" ? (
                      <div role="alert" className="mt-4 flex items-start gap-2 rounded-2xl border border-[#e5908d]/25 bg-[#e5908d]/[.07] p-4 text-sm text-[#f2d2ce]"><WarningCircle size={20} className="mt-0.5 shrink-0" />{copy(session.cameraError)}</div>
                    ) : null}
                    {session.visionError && <div role="alert" className="mt-4 flex items-start gap-2 rounded-2xl border border-[#e5908d]/25 bg-[#e5908d]/[.07] p-4 text-sm text-[#f2d2ce]"><WarningCircle size={20} className="mt-0.5 shrink-0" />{copy("visionError")}</div>}
                  </div>
                  <div className="placement-checklist">
                    <h2 className="placement-guide-heading">{copy("cameraChecklist")}</h2>
                    <ol className="placement-guide" aria-label={copy("cameraChecklist")}>
                      <li><span className="placement-guide-index">01</span><span className="placement-guide-art"><ChecklistIllustration kind="distance" /></span><span className="placement-guide-copy"><strong>{copy("distance")}</strong></span></li>
                      <li><span className="placement-guide-index">02</span><span className="placement-guide-art"><ChecklistIllustration kind="fullView" /></span><span className="placement-guide-copy"><strong>{copy("fullView")}</strong></span></li>
                      <li><span className="placement-guide-index">03</span><span className="placement-guide-art"><ChecklistIllustration kind="lighting" /></span><span className="placement-guide-copy"><strong>{copy("lighting")}</strong></span></li>
                    </ol>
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
                    <button className="primary-button" type="button" onClick={() => setScreen("calibration")} disabled={session.cameraStatus !== "ready"}>
                      {copy("continue")} <ArrowRight size={19} weight="bold" />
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
                    <h1 className="screen-heading" id="calibration-title">{session.measuringReach || (session.calibrationReady && !session.reachReady) ? copy("rangeMeasureTitle") : session.reachReady ? copy("reachReady") : copy("holdStill")}</h1>
                    <p className="screen-description">{session.measuringReach || (session.calibrationReady && !session.reachReady) ? copy("baselineLead") : session.reachReady ? copy("rangeCompleteLead") : copy("calibrationLead")}</p>
                    <div className="calibration-readout">
                      <div className="calibration-orbit" role="progressbar" aria-label={copy(session.measuringReach ? "reachChecking" : "calibrationProgress")} aria-valuenow={session.measuringReach ? session.reachProgress : session.calibrationProgress} aria-valuemin={0} aria-valuemax={100} style={{ background: `conic-gradient(var(--green) ${session.measuringReach ? session.reachProgress : session.calibrationProgress}%, rgba(255,254,242,.12) 0)` }}>
                        <div className="calibration-orbit-core">
                          {session.reachReady || session.measuringReach ? (
                            <><strong>{session.measuredReach > 0 ? `${session.measuredReach}°` : "—"}</strong><span>{copy(session.measuringReach ? "liveReach" : "observedReach")}</span></>
                          ) : session.calibrationReady && !session.measuringReach ? (
                            <Check size={26} weight="bold" aria-hidden="true" />
                          ) : (
                            <>
                              <strong>{session.measuringReach ? `${Math.ceil((100 - session.reachProgress) * 0.1)}s` : `${Math.ceil((100 - session.calibrationProgress) * 0.03)}s`}</strong>
                              <span>{copy("calibrationTimerLabel")}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="calibration-readout-copy">
                        <span className="calibration-status"><i className={session.reachReady || session.calibrationReady ? "is-ready" : ""} />{session.measuringReach ? copy("reachChecking") : session.reachReady ? copy("reachReady") : session.calibrationReady ? copy("calibrationReady") : copy("calibrating")}</span>
                        {session.reachReady && <span className="quiet text-sm">{copy("baselineNotice")}</span>}
                      </div>
                    </div>
                  </div>
                  <div className="calibration-stage">
                    <div className="calibration-stage-heading">
                      <span className="placement-stage-label">{copy("cameraPreview")}</span>
                      <span className="placement-stage-status" data-ready={session.cameraStatus === "ready"}><i className={session.cameraStatus === "ready" ? "is-ready" : ""} />{copy(session.cameraStatus === "ready" ? "cameraReady" : "cameraOff")}</span>
                    </div>
                    <div className="calibration-preview">
                      <CameraView videoRef={session.attachVideo} poseCanvasRef={session.attachPoseOverlay} poseOverlayEnabled={session.poseOverlayEnabled} onTogglePoseOverlay={session.togglePoseOverlay} onSwitchCamera={() => void session.switchCamera()} cameraFacingMode={session.cameraFacingMode} light="green" cameraReady={session.cameraStatus === "ready"} language={language} showHud={false} />
                    </div>
                  </div>
                </div>
                {session.visionError && <div role="alert" className="mb-4 flex items-center justify-between gap-4 rounded-2xl border border-[#e5908d]/25 bg-[#e5908d]/[.07] p-4 text-sm text-[#f2d2ce]"><span>{copy("visionError")}</span><button className="quiet-button" type="button" onClick={() => session.calibrationReady ? session.startReachAssessment() : session.startCalibration()}>{copy("retry")}</button></div>}
                <div className="step-footer"><button className="quiet-button" type="button" onClick={() => setScreen("placement")}><ArrowLeft size={18} /> {copy("placementStep")}</button><div className="button-row">{session.calibrationReady && !session.reachReady && <button className="secondary-button" type="button" onClick={() => session.startReachAssessment()} disabled={session.measuringReach}>{session.measuringReach ? copy("reachChecking") : copy("startReachCheck")}</button>}<button className="primary-button" type="button" disabled={!session.calibrationReady || !session.reachReady || session.measuringReach || session.patientPlan?.status !== "ready" || !session.patientPlan.exercises.includes(exercise)} onClick={() => { if (session.startSession()) setScreen("exercise"); }}>{session.calibrationReady ? copy("beginSession") : copy("waitingForCalibration")} <Play size={18} weight="fill" /></button></div></div>
              </section>
            )}

            {screen === "exercise" && (
              <section className="flex flex-1 flex-col" aria-labelledby="exercise-title">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                  <div><div className="eyebrow">{practiceLabel(mode, patientProfile?.seated ?? true, language)} · {exerciseName(exercise, language)}</div><h1 className="screen-heading mb-0" id="exercise-title">{copy("exerciseTitle")}</h1></div>
                  <span className="pill"><span className="status-dot" /> {copy("cameraOn")}</span>
                </div>
                {session.audioWarning && <p className="intake-stop" role="status">{copy("tamilAudioUnavailable")}</p>}
                <div className="training-layout">
                  <div>
                    <CameraView videoRef={session.attachVideo} poseCanvasRef={session.attachPoseOverlay} poseOverlayEnabled={session.poseOverlayEnabled} onTogglePoseOverlay={session.togglePoseOverlay} onSwitchCamera={() => void session.switchCamera()} cameraFacingMode={session.cameraFacingMode} light={session.light} cameraReady={session.cameraStatus === "ready"} language={language} />
                    <div className="feedback-banner mt-4" data-light={session.light} role="status" aria-live="polite">
                      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white/[.06]">
                        {session.light === "green" ? <CheckCircle size={23} weight="fill" className="text-[#79ba94]" /> : <WarningCircle size={23} weight="fill" className={session.light === "red" ? "text-[#e5908d]" : "text-[#e3b969]"} />}
                      </span>
                      <div><div className="font-extrabold">{copy(feedbackCopyKey[session.message])}</div><div className="mt-1 text-xs text-[#bac4cc]">{copy("ruleCheck")} · {session.light.toUpperCase()}</div></div>
                    </div>
                    {session.exerciseMismatch && <div className="exercise-mismatch-banner" role="alert">{copy(exercise === "front_raise" ? "wrongSideMovement" : "wrongFrontMovement")}</div>}
                    {session.patientPlan?.status === "ready" && <div className="patient-dose-progress" role="status" aria-live="polite">
                      <strong>{session.restSecondsLeft > 0 ? `${copy("resting")} · ${session.restSecondsLeft}s` : `${copy("set")} ${Math.min(session.completedSets + 1, session.patientPlan.sets)} / ${session.patientPlan.sets}`}</strong>
                      <span>{session.repsInSet} / {session.patientPlan.reps} {copy("cleanReps")}</span>
                    </div>}
                  </div>
                  <aside className="training-sidebar" aria-label="Session feedback">
                    <div className="metric-grid">
                      <div className="metric-card"><div className="metric-label">{copy("trueReps")}</div><div className="metric-value text-[#79ba94]">{session.trueReps}</div></div>
                      <div className="metric-card"><div className="metric-label">{copy("blockedReps")}</div><div className="metric-value text-[#e5908d]">{session.blockedReps}</div></div>
                    </div>
                    <div className="surface model-signal" role="status" aria-live="polite">
                      <div className="model-signal-heading"><span className="status-dot" /><strong>{copy("modelSignal")}</strong></div>
                      <div className="model-signal-value">
                        {session.latestModelLabel
                          ? `${copy("modelEstimate")}: ${copy(modelLabelCopy[session.latestModelLabel] ?? "modelWaiting")}`
                          : session.modelStatus === "loading" ? copy("modelLoading")
                            : session.modelStatus === "unavailable" ? copy("modelUnavailable") : copy("modelWaiting")}
                      </div>
                      <span>{copy("modelNote")}</span>
                    </div>
                    <div className="surface flex items-center gap-4 p-5">
                      <svg className="-rotate-90" width="82" height="82" viewBox="0 0 72 72" role="img" aria-label={`${copy("armAngle")}: ${session.armAngle} degrees`}>
                        <circle cx="36" cy="36" r="28" fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="7" />
                        <circle cx="36" cy="36" r="28" fill="none" stroke="#FFFEF2" strokeWidth="7" strokeLinecap="round" strokeDasharray={`${(session.armAngle / 90) * 176} 176`} />
                      </svg>
                        <div><div className="metric-label">{copy("armAngle")}</div><div className="metric-value">{session.armAngle}°</div><div className="quiet mt-2 text-xs">{copy("sessionTarget")}: {session.targetAngle}°</div></div>
                    </div>
                    <button className="secondary-button w-full" type="button" onClick={finishSession}>{copy("endSession")} <ArrowRight className="rotate-90" size={18} /></button>
                  </aside>
                </div>
              </section>
            )}

            {screen === "summary" && session.summary && (
              <section className="flex flex-1 flex-col" aria-labelledby="summary-title">
                <ScreenHeading id="summary-title" eyebrow={`${practiceLabel(mode, patientProfile?.seated ?? true, language)} · ${exerciseName(exercise, language)}`} title={copy("summaryTitle")} description={copy("summaryLead")} />
                {!checkinSaved ? <div className="surface session-checkin">
                  <div className="session-checkin-heading"><strong>{copy("checkinTitle")}</strong><span className="quiet intake-disclaimer">{copy("reportNotice")}</span></div>
                  <div className="intake-grid">
                    <label className="intake-field"><span>{copy("painAfter")} · {checkinPain}/10</span><input className="intake-range" type="range" min="0" max="10" step="1" value={checkinPain} onChange={(event) => setCheckinPain(Number(event.target.value))} /><span className="intake-range-labels"><span>0</span><span>10</span></span></label>
                    <label className="intake-field"><span>{copy("difficultyAfter")}</span><ThemeSelect value={String(checkinDifficulty)} ariaLabel={copy("difficultyAfter")} placeholder={copy("chooseDifficulty")} onChange={(value) => setCheckinDifficulty(Number(value))} options={[
                      { value: "1", label: copy("difficultyEasy") }, { value: "2", label: copy("difficultyOkay") }, { value: "4", label: copy("difficultyHard") },
                    ]} /></label>
                  </div>
                  {checkinError && <p className="intake-stop" role="alert">{copy("intakeStorageError")}</p>}
                  {checkinRequired && <p className="intake-stop" role="alert">{copy("checkinRequired")}</p>}
                  <div className="button-row session-checkin-actions"><button className="primary-button" type="button" onClick={() => void saveCheckin()} disabled={checkinSaving || checkinDifficulty === ""}>{checkinSaving ? copy("intakeSaving") : copy("saveCheckin")} <ArrowRight size={18} /></button></div>
                </div> : <p className="checkin-saved" role="status">{copy("checkinSaved")}</p>}
                {session.historySyncError && <p className="intake-stop" role="status">{copy("historySyncWarning")}</p>}
                <div className="summary-grid">
                  <div className="surface summary-card"><div className="metric-label">{copy("trueReps")}</div><div className="metric-value text-[#79ba94]">{session.summary.trueReps}</div></div>
                  <div className="surface summary-card"><div className="metric-label">{copy("blockedReps")}</div><div className="metric-value text-[#e5908d]">{session.summary.blockedReps}</div></div>
                  <div className="surface summary-card"><div className="metric-label">{copy("formScore")}</div><div className="metric-value">{session.summary.formScore}<span className="text-xl text-[#bac4cc]">%</span></div></div>
                  <div className="surface summary-card"><div className="metric-label">{copy("bestAngle")}</div><div className="metric-value">{session.summary.maxPainFreeAngle}°</div></div>
                </div>
                <div className="section-gap"><LeanChart values={session.leanHistory} label={copy("lean")} /></div>
                <div className="step-footer print:hidden"><span className="quiet text-sm">{new Date(session.summary.startedAt).toLocaleString(language === "ta" ? "ta-IN" : "en-IN")} · {copy("reportNotice")}</span><div className="button-row"><button className="secondary-button" type="button" onClick={() => void downloadPdf()} disabled={creatingReport}><DownloadSimple size={19} /> {creatingReport ? (language === "ta" ? "தயாராகிறது…" : "Preparing…") : copy("downloadReport")}</button><button className="primary-button" type="button" disabled={!checkinSaved} onClick={() => { session.resetSession(); beginSetup(); }}>{copy("newSession")} <ArrowRight size={19} /></button></div></div>
              </section>
            )}

            {screen === "summary" && !session.summary && (
              <section className="flex flex-1 flex-col justify-center"><ScreenHeading id="summary-title" eyebrow={copy("navReport")} title={copy("navReport")} description={copy("reportEmpty")} /><button className="primary-button w-fit" type="button" onClick={beginSetup}>{copy("startSession")} <ArrowRight size={18} /></button></section>
            )}

            {screen === "history" && (
              <section className="flex flex-1 flex-col" aria-labelledby="history-title">
                <ScreenHeading id="history-title" eyebrow={copy("navHistory")} title={copy("historyTitle")} description={copy("historyLead")} />
                {patientProfile && <div className="history-toolbar print:hidden"><button className="secondary-button" type="button" onClick={() => void downloadProgressPdf()} disabled={creatingReport}><DownloadSimple size={18} /> {creatingReport ? (language === "ta" ? "தயாராகிறது…" : "Preparing…") : copy("downloadProgress")}</button></div>}
                {session.historySyncError && <p className="intake-stop" role="status">{copy("historySyncWarning")}</p>}
                <div className="surface history-trend">
                  <div><span className="eyebrow">{copy("trendTitle")}</span><strong>{copy(trendKey)}</strong><p>{copy("trendNote")}</p></div>
                </div>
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
                    <button className="primary-button" type="button" onClick={beginSetup}>{copy("start")} <ArrowRight size={19} /></button>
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
  return (
    <AuthGate language={language} onLanguageChange={setLanguage}>
      <NeuroAlignExperience language={language} setLanguage={setLanguage} />
    </AuthGate>
  );
}

