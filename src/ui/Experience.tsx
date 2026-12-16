"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle,
  ClockCounterClockwise,
  DownloadSimple,
  MagnifyingGlass,
  Play,
  VideoCamera,
  WarningCircle,
} from "@phosphor-icons/react";
import { useAccountActions } from "@/ui/AuthGate";
import { apiClient, BackendUnavailableError } from "@/lib/apiClient";
import { supabase } from "@/lib/supabase";
import { useSession, type Exercise, type Mode, type Side } from "@/ui/hooks/useSession";
import type { MessageKey as CoreMessageKey, SessionSummary } from "@/types";
import { loadPatientProfile, listSessionCheckins, savePatientProfile, saveSessionCheckin, type PatientCondition, type PatientProfile, type PatientReach, type SessionCheckin } from "@/storage/patient";
import { saveSession } from "@/storage/history";
import { t, type Language, type MessageKey as UiMessageKey } from "@/ui/i18n";
import { unlockAudio } from "@/ui/audio";
import { ThemeSelect } from "@/ui/components/ThemeSelect";
import { Header, MobileNavigation, ScreenHeading, StepProgress, type NavigationValue } from "@/ui/components/NavigationChrome";
import { ChecklistIllustration, ExerciseCard } from "@/ui/components/Illustrations";
import { CameraView, LeanChart } from "@/ui/components/CameraView";

type Screen = "intake" | "home" | "setup" | "placement" | "calibration" | "exercise" | "summary" | "history";

const reachCeilings: Record<PatientReach, number> = { none: 0, waist: 45, chest: 75, shoulder: 100, above: 135 };
const PROFILE_CACHE_PREFIX = "neuroalign.patient-profile.v1.";
const CHECKINS_CACHE_PREFIX = "neuroalign.session-checkins.v1.";

function isValidPatientProfile(value: unknown): value is PatientProfile {
  if (!value || typeof value !== "object") return false;
  const p = value as Partial<PatientProfile>;
  return (
    (p.condition === "stroke" || p.condition === "frozen" || p.condition === "fracture" || p.condition === "general")
    && (p.side === "left" || p.side === "right")
    && typeof p.painToday === "number"
    && Number.isFinite(p.painToday)
    && (p.reach === "none" || p.reach === "waist" || p.reach === "chest" || p.reach === "shoulder" || p.reach === "above")
    && typeof p.seated === "boolean"
    && typeof p.therapistRestriction === "boolean"
    && typeof p.redFlags === "boolean"
    && p.consent === true
    && typeof p.baselineAngle === "number"
    && Number.isFinite(p.baselineAngle)
  );
}

function isValidCheckin(value: unknown): value is SessionCheckin {
  if (!value || typeof value !== "object") return false;
  const c = value as Partial<SessionCheckin>;
  return (
    typeof c.sessionId === "string"
    && c.sessionId.length > 0
    && (c.side === "left" || c.side === "right")
    && typeof c.seated === "boolean"
    && typeof c.painAfter === "number"
    && Number.isFinite(c.painAfter)
    && typeof c.difficulty === "number"
    && Number.isFinite(c.difficulty)
    && typeof c.createdAt === "number"
    && Number.isFinite(c.createdAt)
  );
}

function readCachedProfile(userId: string): PatientProfile | null | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = localStorage.getItem(`${PROFILE_CACHE_PREFIX}${userId}`);
    if (raw === null) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null) return null;
    return isValidPatientProfile(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function writeCachedProfile(userId: string, profile: PatientProfile | null) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(`${PROFILE_CACHE_PREFIX}${userId}`, JSON.stringify(profile));
  } catch {
    // Ignore storage errors; Supabase remains the source of truth.
  }
}

function readCachedCheckins(userId: string): SessionCheckin[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(`${CHECKINS_CACHE_PREFIX}${userId}`);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter(isValidCheckin) : [];
  } catch {
    return [];
  }
}

function safeDateTag(timestampMs: number): string {
  if (!Number.isFinite(timestampMs)) return new Date().toISOString().slice(0, 10);
  const dt = new Date(timestampMs);
  return Number.isNaN(dt.getTime()) ? new Date().toISOString().slice(0, 10) : dt.toISOString().slice(0, 10);
}

function safeFormatDateTime(timestampMs: number, locale: string): string {
  if (!Number.isFinite(timestampMs)) return "—";
  const dt = new Date(timestampMs);
  return Number.isNaN(dt.getTime()) ? "—" : dt.toLocaleString(locale);
}

function safeFormatDate(timestampMs: number, locale: string): string {
  if (!Number.isFinite(timestampMs)) return "—";
  const dt = new Date(timestampMs);
  return Number.isNaN(dt.getTime()) ? "—" : dt.toLocaleDateString(locale);
}

function scrollBehavior(): ScrollBehavior {
  if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return "auto";
  }
  return "smooth";
}

function writeCachedCheckins(userId: string, checkins: SessionCheckin[]) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(`${CHECKINS_CACHE_PREFIX}${userId}`, JSON.stringify(checkins));
  } catch {
    // Ignore storage errors.
  }
}

function initialScreenForProfile(profile: PatientProfile | null | undefined): Screen {
  if (profile === undefined) return "home";
  if (!profile) return "intake";
  if (profile.condition !== "stroke" && profile.condition !== "frozen") return "intake";
  return "home";
}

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

export default function NeuroAlignExperience({ language, setLanguage }: { language: Language; setLanguage: (language: Language) => void }) {
  const { userId } = useAccountActions();
  const initialCachedProfile = readCachedProfile(userId);
  const initialProfile = initialCachedProfile ?? null;

  const [screen, setScreen] = useState<Screen>(() => initialScreenForProfile(initialCachedProfile));
  const [patientProfile, setPatientProfile] = useState<PatientProfile | null>(() => initialProfile);
  const [patientSaving, setPatientSaving] = useState(false);
  const [patientError, setPatientError] = useState("");
  const [condition, setCondition] = useState<PatientCondition | "">(() =>
    initialProfile && (initialProfile.condition === "stroke" || initialProfile.condition === "frozen") ? initialProfile.condition : "",
  );
  const [painToday, setPainToday] = useState(() => initialProfile?.painToday ?? 0);
  const [reach, setReach] = useState<PatientReach | "">(() => initialProfile?.reach ?? "");
  const [seated, setSeated] = useState(() => initialProfile?.seated ?? true);
  const [restrictionAnswer, setRestrictionAnswer] = useState<"yes" | "no" | "">(() =>
    initialProfile ? (initialProfile.therapistRestriction ? "yes" : "no") : "",
  );
  const [redFlags, setRedFlags] = useState(() => initialProfile?.redFlags ?? false);
  const [intakeConsent, setIntakeConsent] = useState(() => initialProfile?.consent ?? false);
  const [checkinPain, setCheckinPain] = useState(0);
  const [checkinDifficulty, setCheckinDifficulty] = useState<number | "">("");
  const [checkins, setCheckins] = useState<SessionCheckin[]>(() => readCachedCheckins(userId));
  const [checkinSaved, setCheckinSaved] = useState(false);
  const [checkinDismissed, setCheckinDismissed] = useState(false);
  const [checkinError, setCheckinError] = useState(false);
  const [checkinRequired, setCheckinRequired] = useState(false);
  const [checkinSaving, setCheckinSaving] = useState(false);
  const [reportError, setReportError] = useState(false);
  const [mode, setMode] = useState<Mode>(() => initialProfile ? patientMode(initialProfile.condition) : "stroke");
  const [exercise, setExercise] = useState<Exercise>("front_raise");
  const [side, setSide] = useState<Side | "">(() => initialProfile?.side ?? "");
  const [creatingReport, setCreatingReport] = useState(false);
  const [historyQuery, setHistoryQuery] = useState("");
  const [searchedHistory, setSearchedHistory] = useState<SessionSummary[] | null>(null);
  const [searchingHistory, setSearchingHistory] = useState(false);

  const accountLoadPromiseRef = useRef<Promise<PatientProfile | null> | null>(null);
  const navigationRequestIdRef = useRef(0);
  const checkinBoxRef = useRef<HTMLDivElement>(null);
  const continueButtonRef = useRef<HTMLButtonElement>(null);
  const beginSessionButtonRef = useRef<HTMLButtonElement>(null);
  const historySearchInputRef = useRef<HTMLInputElement>(null);
  const [restAnnouncement, setRestAnnouncement] = useState("");
  const prevRestSecondsRef = useRef(0);
  const intakeConditionLabelId = useId();
  const intakeArmLabelId = useId();
  const intakeReachLabelId = useId();
  const intakePainInputId = useId();
  const intakeRestrictionLabelId = useId();
  const difficultyLabelId = useId();
  const checkinPainInputId = useId();
  const planTitleId = useId();

  const session = useSession({
    userId,
    mode,
    exercise,
    side: side === "left" ? "left" : "right",
    language,
    maxTargetAngle: patientProfile ? reachCeilings[patientProfile.reach] : undefined,
    baselineAngle: (patientProfile?.side === side && patientProfile.baselineAngle > 0) ? patientProfile.baselineAngle : 0,
    patientProfile,
    checkins,
  });
  const copy = (key: UiMessageKey) => t(language, key);

  useEffect(() => {
    const plan = session.patientPlan;
    if (!session.measuringReach && plan?.status === "ready" && !plan.exercises.includes(exercise)) {
      setExercise(plan.exercises[0]);
    }
  }, [exercise, session.measuringReach, session.patientPlan]);

  useEffect(() => {
    if (screen === "setup" || screen === "placement") {
      void session.preloadPose().catch(() => undefined);
    } else if (screen === "summary" || screen === "history") {
      void import("@/report/pdf").catch(() => undefined);
    }
  }, [screen, session.preloadPose]);

  useEffect(() => {
    let cancelled = false;
    const cached = readCachedProfile(userId);
    const cachedCheckins = readCachedCheckins(userId);
    if (cached !== undefined) {
      setPatientProfile(cached);
      setCheckins(cachedCheckins);
      setScreen((current) => current === "home" || current === "intake" || current === "placement" ? initialScreenForProfile(cached) : current);
    }

    const syncAccountData = async (): Promise<PatientProfile | null> => {
      try {
        if (!supabase) throw new Error("Supabase is not configured.");
        const [saved, savedCheckins] = await Promise.all([
          loadPatientProfile(),
          listSessionCheckins(),
        ]);
        if (cancelled) return saved;
        writeCachedProfile(userId, saved);
        writeCachedCheckins(userId, saved ? savedCheckins : []);
        setPatientProfile(saved);
        setCheckins(saved ? savedCheckins : []);
        setPatientError("");
        if (saved) {
          setCondition(saved.condition === "stroke" || saved.condition === "frozen" ? saved.condition : "");
          setPainToday(saved.painToday);
          setReach(saved.reach);
          setSeated(saved.seated);
          setRestrictionAnswer(saved.therapistRestriction ? "yes" : "no");
          setRedFlags(saved.redFlags);
          setIntakeConsent(saved.consent);
          setSide(saved.side);
          setMode(patientMode(saved.condition));
          setScreen((current) => {
            // Only adjust initial landing screens so we never yank an already-active flow.
            if (current !== "home" && current !== "intake" && current !== "placement") return current;
            if (saved.condition !== "stroke" && saved.condition !== "frozen") return "intake";
            return current === "intake" && cached === undefined ? "home" : current;
          });
        } else {
          setScreen((current) => current === "home" ? "intake" : current);
        }
        return saved;
      } catch (error) {
        console.error("Unable to load the patient profile", error);
        if (!cancelled && cached === undefined) {
          setPatientProfile(null);
          setCheckins([]);
          setPatientError(t(language, "intakeStorageError"));
        }
        return cached ?? null;
      }
    };

    accountLoadPromiseRef.current = syncAccountData();
    return () => { cancelled = true; };
  }, [userId]);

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
      clinicianCleared: false,
      redFlags,
      consent: true,
      baselineAngle: needsNewBaseline ? reachCeilings[reach] : (patientProfile?.baselineAngle || reachCeilings[reach]),
      baselineRecordedAt: needsNewBaseline ? Date.now() : (patientProfile?.baselineRecordedAt ?? Date.now()),
    };
    try {
      await savePatientProfile(nextProfile);
      writeCachedProfile(userId, nextProfile);
      setPatientProfile(nextProfile);
      setMode(patientMode(condition));
      const stopReason = patientStopReason(nextProfile, language);
      if (!stopReason) void unlockAudio();
      setScreen("home");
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
      session.markSessionSynced();
      const checkinSide = side || patientProfile?.side || "right";
      await saveSessionCheckin({
        sessionId: session.summary.id,
        side: checkinSide,
        seated: patientProfile?.seated ?? true,
        painAfter: checkinPain,
        difficulty: checkinDifficulty,
      });
      const updatedCheckins = [
        { sessionId: session.summary.id, side: checkinSide, seated: patientProfile?.seated ?? true, painAfter: checkinPain, difficulty: checkinDifficulty, createdAt: Date.now() },
        ...checkins.filter((item) => item.sessionId !== session.summary!.id),
      ];
      setCheckins(updatedCheckins);
      writeCachedCheckins(userId, updatedCheckins);
      setCheckinSaved(true);
    } catch (error) {
      console.error("Unable to save the session check-in", error);
      setCheckinError(true);
    } finally {
      setCheckinSaving(false);
    }
  }

  useEffect(() => {
    if (screen !== "calibration") return;
    if (session.cameraStatus !== "ready" && session.cameraStatus !== "requesting") {
      setScreen("placement");
      return;
    }
    if (session.cameraStatus === "ready") {
      session.startCalibration();
    }
  }, [screen, session.cameraStatus]);

  useEffect(() => {
    if (screen === "summary") session.stopCamera();
  }, [screen]);

  useEffect(() => {
    const titles: Record<Screen, UiMessageKey> = {
      intake: "intakeTitle",
      home: "appName",
      setup: "setUp",
      placement: "placement",
      calibration: "calibration",
      exercise: "exerciseTitle",
      summary: "summaryTitle",
      history: "historyTitle",
    };
    const appTitle = copy("appName");
    const pageTitle = copy(titles[screen]);
    document.title = screen === "home" ? appTitle : `${pageTitle} — ${appTitle}`;
  }, [language, screen]);

  useEffect(() => {
    if (screen === "placement" && session.cameraStatus === "ready") {
      continueButtonRef.current?.focus();
    }
  }, [screen, session.cameraStatus]);

  useEffect(() => {
    if (screen === "calibration" && session.reachReady) {
      beginSessionButtonRef.current?.focus();
    }
  }, [screen, session.reachReady]);

  useEffect(() => {
    const prev = prevRestSecondsRef.current;
    const curr = session.restSecondsLeft;
    prevRestSecondsRef.current = curr;
    if (curr > 0 && prev === 0) setRestAnnouncement(copy("restStarted"));
    else if (curr === 10 && prev !== 10) setRestAnnouncement(copy("restTenSeconds"));
    else if (curr === 0 && prev > 0) setRestAnnouncement(copy("restComplete"));
  }, [language, session.restSecondsLeft]);

  const activeNavigation: NavigationValue = screen === "home"
    ? "home"
    : screen === "history"
      ? "history"
      : screen === "summary"
        ? "report"
        : "train";

  const needsCheckinOnSummary = Boolean(
    screen === "summary"
    && session.summary
    && (session.summary.trueReps + session.summary.blockedReps > 0)
    && !checkinSaved
    && !checkinDismissed,
  );

  async function navigate(value: string) {
    const next = value as NavigationValue;
    const reqId = ++navigationRequestIdRef.current;
    setReportError(false);
    if (needsCheckinOnSummary) {
      setCheckinRequired(true);
      checkinBoxRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "nearest" });
      return;
    }
    let resolvedProfile = patientProfile;
    if (!resolvedProfile && accountLoadPromiseRef.current) {
      resolvedProfile = await accountLoadPromiseRef.current;
      if (navigationRequestIdRef.current !== reqId) return;
    }
    if (!resolvedProfile) {
      if (next === "home") setScreen("home");
      else if (next === "history") setScreen("history");
      else if (next === "report") setScreen("summary");
      else setScreen("intake");
      return;
    }
    if (next === "train" && patientStopReason(resolvedProfile, language)) { setScreen("intake"); return; }
    if (screen === "placement" || screen === "calibration") session.stopCamera();
    if (session.running) {
      finishSession();
      return;
    }
    if (next === "home") setScreen("home");
    if (next === "history") setScreen("history");
    if (next === "report") setScreen("summary");
    if (next === "train") {
      void unlockAudio();
      setScreen("setup");
    }
  }

  async function beginSetup() {
    const reqId = ++navigationRequestIdRef.current;
    setReportError(false);
    if (needsCheckinOnSummary) {
      setCheckinRequired(true);
      checkinBoxRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "nearest" });
      return;
    }
    let resolvedProfile = patientProfile;
    if (!resolvedProfile && accountLoadPromiseRef.current) {
      resolvedProfile = await accountLoadPromiseRef.current;
      if (navigationRequestIdRef.current !== reqId) return;
    }
    if (!resolvedProfile || patientStopReason(resolvedProfile, language)) { setScreen("intake"); return; }
    void unlockAudio();
    setScreen("setup");
  }

  function finishSession() {
    setCheckinSaved(false);
    setCheckinDismissed(false);
    setCheckinError(false);
    setCheckinRequired(false);
    setReportError(false);
    setCheckinPain(patientProfile?.painToday ?? 0);
    setCheckinDifficulty("");
    session.finishSession();
    setScreen("summary");
  }

  const stopReason = patientStopReason(patientProfile, language);
  const currentSide = patientProfile?.side ?? (side || "right");
  const currentSeated = patientProfile?.seated ?? true;
  const { comparableSessions, trendExercise, trendKey } = useMemo(() => {
    const checkedInAll = session.history
      .map((item) => ({
        session: item,
        checkin: checkins.find((entry) => entry.sessionId === item.id && entry.side === currentSide && entry.seated === currentSeated),
      }))
      .filter((entry): entry is { session: (typeof session.history)[number]; checkin: SessionCheckin } => Boolean(entry.checkin));

    const selectedExerciseSessions = checkedInAll.filter(({ session: item }) => item.mode === mode && item.exercise === exercise);
    const nextComparable = selectedExerciseSessions.length > 0 ? selectedExerciseSessions : checkedInAll.filter(({ session: item }) => item.mode === mode);
    const nextTrendExercise = selectedExerciseSessions.length > 0 ? exercise : nextComparable[0]?.session.exercise ?? exercise;

    let nextTrendKey: UiMessageKey = "trendNeedMore";
    if (nextComparable.length >= 4) {
      const recent = nextComparable.slice(0, 2);
      const earlier = nextComparable.slice(2, 4);
      const mean = (values: number[]) => values.reduce((total, value) => total + value, 0) / values.length;
      const recentPain = mean(recent.map(({ checkin }) => checkin.painAfter));
      const earlierPain = mean(earlier.map(({ checkin }) => checkin.painAfter));
      const recentDifficulty = mean(recent.map(({ checkin }) => checkin.difficulty));
      const earlierDifficulty = mean(earlier.map(({ checkin }) => checkin.difficulty));
      const recentForm = mean(recent.map(({ session: item }) => item.formScore));
      const earlierForm = mean(earlier.map(({ session: item }) => item.formScore));
      const recentAngle = mean(recent.map(({ session: item }) => item.maxPainFreeAngle));
      const earlierAngle = mean(earlier.map(({ session: item }) => item.maxPainFreeAngle));
      if (recentPain >= earlierPain + 1 || recentDifficulty >= earlierDifficulty + 1 || recentForm <= earlierForm - 10 || recentAngle <= earlierAngle - 15) nextTrendKey = "trendHarder";
      else if (recentPain <= earlierPain - 1 || recentDifficulty <= earlierDifficulty - 1 || recentForm >= earlierForm + 10 || recentAngle >= earlierAngle + 15) nextTrendKey = "trendImproving";
      else nextTrendKey = "trendSteady";
    }
    return { comparableSessions: nextComparable, trendExercise: nextTrendExercise, trendKey: nextTrendKey };
  }, [session.history, checkins, currentSide, currentSeated, mode, exercise]);

  async function downloadPdf() {
    if (!session.summary || creatingReport) return;
    setCreatingReport(true);
    setReportError(false);
    try {
      const payload = {
        summary: session.summary,
        modeName: modeName(session.summary.mode, "en"),
        exerciseName: exerciseName(session.summary.exercise, "en"),
        side: side || patientProfile?.side || "right",
        leanHistory: session.leanHistory,
      };
      let blob: Blob;
      try {
        blob = await apiClient.generateSessionReportPdf(payload);
      } catch (apiError) {
        if (!(apiError instanceof BackendUnavailableError)) throw apiError;
        const { buildReport } = await import("@/report/pdf");
        blob = await buildReport(session.summary, {
          modeName: payload.modeName,
          exerciseName: payload.exerciseName,
          side: payload.side,
          leanHistory: payload.leanHistory,
        });
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `neuroalign-session-${safeDateTag(session.summary.startedAt)}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      console.error("Unable to create the session report", error);
      setReportError(true);
    } finally {
      setCreatingReport(false);
    }
  }

  async function downloadProgressPdf() {
    if (!patientProfile || creatingReport) return;
    setCreatingReport(true);
    setReportError(false);
    try {
      const entries = comparableSessions.map(({ session: item, checkin }) => ({ session: item, checkin }));
      const trend = trendKey === "trendImproving" ? "improving"
        : trendKey === "trendHarder" ? "declining"
          : trendKey === "trendSteady" ? "steady" : "insufficient";
      let blob: Blob;
      try {
        blob = await apiClient.generateProgressReportPdf({
          profile: patientProfile,
          entries,
          plan: session.patientPlan,
          trend,
        });
      } catch (apiError) {
        if (!(apiError instanceof BackendUnavailableError)) throw apiError;
        const { buildProgressReport } = await import("@/report/pdf");
        blob = await buildProgressReport({ profile: patientProfile, entries, plan: session.patientPlan, trend });
      }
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
      setReportError(true);
    } finally {
      setCreatingReport(false);
    }
  }

  useEffect(() => {
    if (screen !== "history") return;
    const trimmed = historyQuery.trim();
    if (!trimmed) {
      setSearchedHistory(null);
      setSearchingHistory(false);
      return;
    }
    let cancelled = false;
    setSearchingHistory(true);
    const timer = window.setTimeout(() => {
      void apiClient
        .searchSessions({ q: trimmed })
        .then((result) => {
          if (!cancelled) setSearchedHistory(result.items);
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          if (error instanceof BackendUnavailableError) {
            const needle = trimmed.toLowerCase();
            setSearchedHistory(
              session.history.filter(
                (item) =>
                  modeName(item.mode, language).toLowerCase().includes(needle)
                  || exerciseName(item.exercise, language).toLowerCase().includes(needle)
                  || item.mode.toLowerCase().includes(needle)
                  || item.exercise.toLowerCase().includes(needle)
                  || item.reps.some((rep) => rep.reasons.some((reason) => reason.toLowerCase().includes(needle))),
              ),
            );
            return;
          }
          setSearchedHistory(session.history);
        })
        .finally(() => {
          if (!cancelled) setSearchingHistory(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [historyQuery, language, screen, session.history]);

  const trimmedHistoryQuery = historyQuery.trim();
  const visibleHistory = trimmedHistoryQuery ? (searchedHistory ?? session.history) : session.history;
  const isExerciseAlert = Boolean(session.wrongHand || session.exerciseMismatch || session.light === "red" || session.message === "rep_blocked");
  const activeArmCopy = copy((side === "left" ? "leftArmLabel" : "rightArmLabel"));

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">{copy("skipToMain")}</a>
      <div className="app-frame">
        <Header language={language} onLanguageChange={setLanguage} navigation={activeNavigation} onNavigate={(value) => void navigate(value)} />
        <main id="main-content" tabIndex={-1} className="screen-wrap" key={screen}>
          <div className="screen-transition flex min-h-full flex-1 flex-col">
            {screen === "intake" && (
              <section className="intake-screen" aria-labelledby="intake-title">
                <ScreenHeading id="intake-title" eyebrow={copy("trainingAid")} title={copy("intakeTitle")} description={copy("intakeLead")} />
                <form className="surface intake-form" onSubmit={(event) => void submitIntake(event)}>
                  <div className="intake-grid">
                    <div className="intake-field">
                      <span id={intakeConditionLabelId}>{copy("intakeCondition")}</span>
                      <ThemeSelect value={condition} ariaLabel={copy("intakeCondition")} ariaLabelledBy={intakeConditionLabelId} placeholder={copy("chooseCondition")} required onChange={(value) => setCondition(value as PatientCondition | "")} options={[
                        { value: "stroke", label: copy("conditionStroke") }, { value: "frozen", label: copy("conditionFrozen") },
                      ]} />
                    </div>
                    <div className="intake-field">
                      <span id={intakeArmLabelId}>{copy("weakArm")}</span>
                      <ThemeSelect value={side} ariaLabel={copy("weakArm")} ariaLabelledBy={intakeArmLabelId} placeholder={copy("chooseArm")} required onChange={(value) => setSide(value as Side)} options={[
                        { value: "left", label: copy("left") }, { value: "right", label: copy("right") },
                      ]} />
                    </div>
                    <div className="intake-field">
                      <span id={intakeReachLabelId}>{copy("intakeReach")}</span>
                      <ThemeSelect value={reach} ariaLabel={copy("intakeReach")} ariaLabelledBy={intakeReachLabelId} placeholder={copy("chooseReach")} required onChange={(value) => setReach(value as PatientReach)} options={[
                        { value: "none", label: copy("reachNone") }, { value: "waist", label: copy("reachWaist") }, { value: "chest", label: copy("reachChest") }, { value: "shoulder", label: copy("reachShoulder") }, { value: "above", label: copy("reachAbove") },
                      ]} />
                    </div>
                    <div className="intake-field">
                      <label htmlFor={intakePainInputId}>{copy("intakePain")} · {painToday}/10</label>
                      <input
                        id={intakePainInputId}
                        className="intake-range"
                        type="range"
                        min="0"
                        max="10"
                        step="1"
                        aria-valuetext={`${painToday} / 10`}
                        value={painToday}
                        onChange={(event) => setPainToday(Number(event.target.value))}
                      />
                      <span className="intake-range-labels" aria-hidden="true"><span>0</span><span>10</span></span>
                    </div>
                    <div className="intake-field">
                      <span id={intakeRestrictionLabelId}>{copy("intakeRestriction")}</span>
                      <ThemeSelect value={restrictionAnswer} ariaLabel={copy("intakeRestriction")} ariaLabelledBy={intakeRestrictionLabelId} placeholder={copy("chooseRestriction")} required onChange={(value) => setRestrictionAnswer(value as "yes" | "no")} options={[
                        { value: "no", label: copy("restrictionNo") }, { value: "yes", label: copy("restrictionYes") },
                      ]} />
                    </div>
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
                    <div className="button-row">
                      {patientProfile && (
                        <button className="quiet-button" type="button" onClick={() => setScreen("home")}>
                          <ArrowLeft size={18} /> {copy("back")}
                        </button>
                      )}
                      <button className="primary-button" type="submit" disabled={!intakeConsent || !condition || !side || !reach || !restrictionAnswer || patientSaving}>
                        {patientSaving ? copy("intakeSaving") : copy("intakeSave")} <ArrowRight size={19} weight="bold" />
                      </button>
                    </div>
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
                    <button className="primary-button hero-start" type="button" onClick={() => void beginSetup()}>{copy("startSession")} <ArrowRight size={20} weight="bold" /></button>
                  </div>
                  {patientProfile && <div className="surface home-baseline">
                    <div><span className="eyebrow">{copy("baselineTitle")}</span><strong>{patientProfile.baselineAngle}° · {patientProfile.side === "left" ? copy("left") : copy("right")} · {patientProfile.seated ? copy("positionSeated") : copy("positionStanding")}</strong><span>{copy("intakePain")}: {patientProfile.painToday}/10</span></div>
                    <button className="quiet-button" type="button" onClick={() => setScreen("intake")}>{copy("updateIntake")}</button>
                  </div>}
                  {stopReason && <p className="intake-stop mt-4" role="alert">{stopReason}</p>}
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
                  {session.patientPlan && <section className="surface patient-plan-card" aria-labelledby={planTitleId}>
                    <div className="patient-plan-heading"><span className="eyebrow" id={planTitleId}>{copy("planTitle")}</span><span className={`patient-plan-status is-${session.patientPlan.status}`}>{copy(session.patientPlan.status === "ready" ? "planReady" : session.patientPlan.status === "assessment" ? "planNeedsAssessment" : "planPaused")}</span></div>
                    {session.patientPlan.status === "ready" ? <div className="patient-plan-details">
                      <strong>{copy("planLevel")} {session.patientPlan.level}</strong>
                      <span>{session.patientPlan.targetAngle}° · {session.patientPlan.reps} × {session.patientPlan.sets} · {session.patientPlan.restSeconds}s {copy("planRest")}</span>
                      <span>{copy(`planAdjustment${session.patientPlan.adjustment.charAt(0).toUpperCase()}${session.patientPlan.adjustment.slice(1)}` as UiMessageKey)}</span>
                    </div> : <p>{copy(session.patientPlan.status === "assessment" ? "planAssessmentHint" : "planPausedHint")}</p>}
                    <small>{copy("planDisclaimer")}</small>
                  </section>}
                </div>
                <div className="step-footer">
                  <button className="quiet-button" type="button" onClick={() => setScreen("home")}><ArrowLeft size={18} /> {copy("navHome")}</button>
                  <div className="button-row">
                    <button
                      className="primary-button"
                      type="button"
                      disabled={!side || !session.patientPlan || session.patientPlan.status === "paused" || (session.patientPlan.status === "ready" && !session.patientPlan.exercises.includes(exercise))}
                      onClick={() => setScreen("placement")}
                    >
                      {copy("continue")} <ArrowRight size={19} weight="bold" />
                    </button>
                  </div>
                </div>
              </section>
            )}

            {screen === "placement" && (
              <section className="placement-screen flex flex-1 flex-col" aria-labelledby="placement-title">
                <StepProgress current={1} language={language} />
                <div className="placement-heading-row">
                  <ScreenHeading id="placement-title" eyebrow={`${practiceLabel(mode, patientProfile?.seated ?? true, language)} · ${activeArmCopy} — ${exerciseName(exercise, language)}`} title={copy("placement")} description={copy("placementLead")} className="placement-heading" />
                  <div className="placement-edition" aria-hidden="true"><span>02</span><i /><span>03</span></div>
                </div>
                <div className="placement-layout">
                  <div className="placement-stage">
                    <div className="placement-stage-heading">
                      <span className="placement-stage-label">{copy("cameraPreview")}</span>
                      <span className="placement-stage-status" role="status" aria-live="polite" data-ready={session.cameraStatus === "ready"}><i aria-hidden="true" className={session.cameraStatus === "ready" ? "is-ready" : ""} />{copy(session.cameraStatus === "ready" ? "cameraReady" : session.cameraStatus === "requesting" ? "loadingCamera" : "cameraOff")}</span>
                    </div>
                    <CameraView videoRef={session.attachVideo} poseCanvasRef={session.attachPoseOverlay} poseOverlayEnabled={session.poseOverlayEnabled} onTogglePoseOverlay={session.togglePoseOverlay} onSwitchCamera={() => void session.switchCamera()} cameraFacingMode={session.cameraFacingMode} light="green" cameraReady={session.cameraStatus === "ready"} language={language} showHud={false} placeholder="camera" />
                    {session.cameraStatus === "ready" && (
                      <div
                        role="status"
                        aria-live="polite"
                        className={`mt-3 flex items-center gap-2 rounded-2xl border px-4 py-3 text-sm ${
                          session.framingStatus === "good"
                            ? "border-[#79ba94]/30 bg-[#79ba94]/[.08] text-[#cfead9]"
                            : "border-[#e3b969]/30 bg-[#e3b969]/[.08] text-[#f3dca8]"
                        }`}
                      >
                        {session.framingStatus === "good" ? (
                          <CheckCircle size={18} weight="fill" className="shrink-0 text-[#79ba94]" aria-hidden="true" />
                        ) : (
                          <WarningCircle size={18} weight="fill" className="shrink-0 text-[#e3b969]" aria-hidden="true" />
                        )}
                        <span>
                          {copy(
                            session.framingStatus === "good"
                              ? "framingGood"
                              : session.framingStatus === "top_clipped"
                                ? "framingTopClipped"
                                : session.framingStatus === "hips_missing"
                                  ? "framingHipsMissing"
                                : session.framingStatus === "turn_to_camera"
                                  ? "framingTurnToCamera"
                                  : "framingNoPerson",
                          )}
                        </span>
                      </div>
                    )}
                    {session.cameraStatus === "denied" || session.cameraStatus === "missing" || session.cameraStatus === "error" ? (
                      <div role="alert" className="mt-4 flex items-start gap-2 rounded-2xl border border-[#e5908d]/25 bg-[#e5908d]/[.07] p-4 text-sm text-[#f2d2ce]"><WarningCircle size={20} className="mt-0.5 shrink-0" />{copy(session.cameraError)}</div>
                    ) : null}
                    {session.visionError && <div role="alert" className="mt-4 flex items-center justify-between gap-4 rounded-2xl border border-[#e5908d]/25 bg-[#e5908d]/[.07] p-4 text-sm text-[#f2d2ce]"><span className="flex items-start gap-2"><WarningCircle size={20} className="mt-0.5 shrink-0" />{copy("visionError")}</span><button className="quiet-button" type="button" onClick={() => void session.startCamera()}>{copy("retry")}</button></div>}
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
                    {session.cameraStatus !== "ready" && (
                      <button
                        className="secondary-button"
                        type="button"
                        disabled={session.cameraStatus === "requesting"}
                        onClick={() => { void unlockAudio(); void session.startCamera(); }}
                      >
                        <VideoCamera size={19} /> {copy(session.cameraStatus === "requesting" ? "loadingCamera" : "enableCamera")}
                      </button>
                    )}
                    <button ref={continueButtonRef} className="primary-button" type="button" onClick={() => { void unlockAudio(); setScreen("calibration"); }} disabled={session.cameraStatus !== "ready"}>
                      {copy("continue")} <ArrowRight size={19} weight="bold" aria-hidden="true" />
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
                    <div className="eyebrow">{copy("calibration")} · {activeArmCopy} · {exerciseName(exercise, language)}</div>
                    <h1 className="screen-heading" id="calibration-title">{session.measuringReach || (session.calibrationReady && !session.reachReady) ? copy("rangeMeasureTitle") : session.reachReady ? copy("reachReady") : copy("holdStill")}</h1>
                    <p className="screen-description">{session.measuringReach || (session.calibrationReady && !session.reachReady) ? copy("baselineLead") : session.reachReady ? copy("rangeCompleteLead") : copy("calibrationLead")}</p>
                    <div className="calibration-readout">
                      <div
                        className="calibration-orbit"
                        role="progressbar"
                        aria-label={copy(session.measuringReach ? "reachChecking" : "calibrationProgress")}
                        aria-valuenow={session.reachReady ? 100 : session.measuringReach ? session.reachProgress : session.calibrationProgress}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuetext={session.reachReady ? `${session.measuredReach}°` : session.measuringReach ? `${session.reachProgress}%` : `${session.calibrationProgress}%`}
                        style={{ background: `conic-gradient(var(--green) ${session.reachReady ? 100 : session.measuringReach ? session.reachProgress : session.calibrationProgress}%, rgba(255,254,242,.12) 0)` }}
                      >
                        <div className="calibration-orbit-core">
                          {session.reachReady ? (
                            <><strong>{`${session.measuredReach}°`}</strong><span>{copy("observedReach")}</span></>
                          ) : session.measuringReach ? (
                            <><strong>{session.measuredReach > 0 ? `${session.measuredReach}°` : "—"}</strong><span>{copy("liveReach")}</span></>
                          ) : !session.calibrationReady ? (
                            <><strong>{`${Math.max(1, Math.ceil((100 - session.calibrationProgress) * 0.03))}s`}</strong><span>{copy("calibrationTimerLabel")}</span></>
                          ) : (
                            <><strong>{session.armVisible ? `${session.armAngle}°` : "—"}</strong><span>{copy("armAngle")}</span></>
                          )}
                        </div>
                      </div>
                      <div className="calibration-readout-copy">
                        <span className="calibration-status" role="status" aria-live="polite"><i aria-hidden="true" className={session.reachReady || session.calibrationReady ? "is-ready" : ""} />{session.measuringReach ? copy("reachChecking") : session.reachReady ? copy("reachReady") : session.calibrationReady ? copy("calibrationReady") : copy("calibrating")}</span>
                        {!session.calibrationReady && session.calibrationHint === "moved" && <span className="text-sm text-[#f0ca7d]" role="status">{copy("calibrationHoldStill")}</span>}
                        {!session.reachReady && (session.calibrationReady ? !session.armVisible : session.calibrationHint === "low_visibility") && <span className="text-sm text-[#f0ca7d]" role="status">{copy("calibrationVisibility")}</span>}
                        {session.reachReady && <span className="quiet text-sm">{copy("baselineNotice")}</span>}
                      </div>
                    </div>
                  </div>
                  <div className="calibration-stage">
                    <div className="calibration-stage-heading">
                      <span className="placement-stage-label">{copy("cameraPreview")}</span>
                      <span className="placement-stage-status" data-ready={session.cameraStatus === "ready"}><i aria-hidden="true" className={session.cameraStatus === "ready" ? "is-ready" : ""} />{copy(session.cameraStatus === "ready" ? "cameraReady" : "cameraOff")}</span>
                    </div>
                    <div className="calibration-preview">
                      <CameraView videoRef={session.attachVideo} poseCanvasRef={session.attachPoseOverlay} poseOverlayEnabled={session.poseOverlayEnabled} onTogglePoseOverlay={session.togglePoseOverlay} onSwitchCamera={() => void session.switchCamera()} cameraFacingMode={session.cameraFacingMode} light="green" cameraReady={session.cameraStatus === "ready"} language={language} showHud={false} />
                    </div>
                  </div>
                </div>
                {session.visionError && <div role="alert" className="mb-4 flex items-center justify-between gap-4 rounded-2xl border border-[#e5908d]/25 bg-[#e5908d]/[.07] p-4 text-sm text-[#f2d2ce]"><span>{copy("visionError")}</span><button className="quiet-button" type="button" onClick={() => session.calibrationReady ? session.startReachAssessment() : session.startCalibration()}>{copy("retry")}</button></div>}
                <div className="step-footer">
                  <button className="quiet-button" type="button" onClick={() => setScreen("placement")}><ArrowLeft size={18} aria-hidden="true" /> {copy("placementStep")}</button>
                  <div className="button-row">
                    {session.calibrationReady && !session.reachReady && (
                      <button className="secondary-button" type="button" onClick={() => { void unlockAudio(); session.startReachAssessment(); }} disabled={session.measuringReach}>
                        {session.measuringReach ? copy("reachChecking") : copy("startReachCheck")}
                      </button>
                    )}
                    <button
                      ref={beginSessionButtonRef}
                      className="primary-button"
                      type="button"
                      disabled={!session.calibrationReady || !session.reachReady || session.measuringReach || session.patientPlan?.status !== "ready" || !session.patientPlan.exercises.includes(exercise)}
                      onClick={() => { void unlockAudio(); if (session.startSession()) setScreen("exercise"); }}
                    >
                      {session.calibrationReady ? copy("beginSession") : copy("waitingForCalibration")} <Play size={18} weight="fill" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </section>
            )}

            {screen === "exercise" && (
              <section className="flex flex-1 flex-col" aria-labelledby="exercise-title">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                  <div><div className="eyebrow">{practiceLabel(mode, patientProfile?.seated ?? true, language)} · {activeArmCopy} · {exerciseName(exercise, language)}</div><h1 className="screen-heading mb-0" id="exercise-title">{copy("exerciseTitle")}</h1></div>
                  <span className="pill"><span className="status-dot" aria-hidden="true" /> {copy("cameraOn")}</span>
                </div>
                <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
                  {session.trueReps > 0 ? `${session.trueReps} ${copy("cleanRepsLabel")}` : ""}
                </div>
                <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
                  {restAnnouncement}
                </div>
                {session.audioWarning && <p className="intake-stop mb-3" role="status">{copy("tamilAudioUnavailable")}</p>}
                {(session.cameraStatus === "denied" || session.cameraStatus === "missing" || session.cameraStatus === "error") && (
                  <div role="alert" className="mb-3 flex items-start gap-2 rounded-2xl border border-[#e5908d]/25 bg-[#e5908d]/[.07] p-4 text-sm text-[#f2d2ce]"><WarningCircle size={20} className="mt-0.5 shrink-0" aria-hidden="true" />{copy(session.cameraError)}</div>
                )}
                <div className="training-layout">
                  <div>
                    <CameraView videoRef={session.attachVideo} poseCanvasRef={session.attachPoseOverlay} poseOverlayEnabled={session.poseOverlayEnabled} onTogglePoseOverlay={session.togglePoseOverlay} onSwitchCamera={() => void session.switchCamera()} cameraFacingMode={session.cameraFacingMode} light={isExerciseAlert ? "red" : session.light} cameraReady={session.cameraStatus === "ready"} language={language} />
                    <div
                      className="feedback-banner mt-4"
                      data-light={isExerciseAlert ? "red" : session.light}
                      role={isExerciseAlert ? "alert" : "status"}
                      aria-live={isExerciseAlert ? "assertive" : "polite"}
                      aria-atomic="true"
                    >
                      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white/[.06]" aria-hidden="true">
                        {!isExerciseAlert && session.light === "green" ? <CheckCircle size={23} weight="fill" className="text-[#79ba94]" /> : <WarningCircle size={23} weight="fill" className={isExerciseAlert ? "text-[#e5908d]" : "text-[#e3b969]"} />}
                      </span>
                      <div>
                        <div className="font-extrabold">
                          {session.wrongHand
                            ? copy(
                                session.wrongHand === "left_for_right"
                                  ? "wrongHandLeft"
                                  : session.wrongHand === "right_for_left"
                                    ? "wrongHandRight"
                                    : session.wrongHand === "both_for_left"
                                      ? "bothHandsLeft"
                                      : "bothHandsRight",
                              )
                            : session.exerciseMismatch
                              ? copy(exercise === "front_raise" ? "wrongSideMovement" : "wrongFrontMovement")
                              : copy(feedbackCopyKey[session.message])}
                        </div>
                        <div className="mt-1 text-xs text-[#bac4cc]">{copy("ruleCheck")} · {copy(isExerciseAlert ? "formCheck" : session.light === "yellow" ? "adjust" : "readyStatus")}</div>
                      </div>
                    </div>
                    {session.patientPlan?.status === "ready" && <div className="patient-dose-progress">
                      <strong>{session.restSecondsLeft > 0 ? `${copy("resting")} · ${session.restSecondsLeft}s` : session.doseComplete ? copy("goalReached") : `${copy("set")} ${Math.min(session.completedSets + 1, session.patientPlan.sets)} / ${session.patientPlan.sets}`}</strong>
                      {session.restSecondsLeft > 0 ? (
                        <button className="quiet-button" type="button" onClick={session.skipRest}>{copy("skipRest")}</button>
                      ) : (
                        <span>{session.doseComplete ? `${session.trueReps} ${copy("cleanReps")}` : `${session.repsInSet} / ${session.patientPlan.reps} ${copy("cleanReps")}`}</span>
                      )}
                    </div>}
                  </div>
                  <aside className="training-sidebar" aria-label={copy("sessionFeedbackLabel")}>
                    <div className="metric-grid">
                      <div className="metric-card"><div className="metric-label">{copy("trueReps")}</div><div className="metric-value text-[#79ba94]">{session.trueReps}</div></div>
                      <div className="metric-card"><div className="metric-label">{copy("blockedReps")}</div><div className="metric-value text-[#e5908d]">{session.blockedReps}</div></div>
                    </div>
                    <div className="surface model-signal" role="status" aria-live="polite">
                      <div className="model-signal-heading"><span className="status-dot" aria-hidden="true" /><strong>{copy("modelSignal")}</strong></div>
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
                        <circle cx="36" cy="36" r="28" fill="none" stroke="#FFFEF2" strokeWidth="7" strokeLinecap="round" strokeDasharray={`${Math.min(176, (session.armAngle / Math.max(90, session.targetAngle)) * 176)} 176`} />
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
                {(session.summary.trueReps + session.summary.blockedReps > 0) && (!checkinSaved && !checkinDismissed ? (
                  <div ref={checkinBoxRef} className="surface session-checkin">
                    <div className="session-checkin-heading"><strong>{copy("checkinTitle")}</strong><span className="quiet intake-disclaimer">{copy("reportNotice")}</span></div>
                    <div className="intake-grid">
                      <div className="intake-field">
                        <label htmlFor={checkinPainInputId}>{copy("painAfter")} · {checkinPain}/10</label>
                        <input
                          id={checkinPainInputId}
                          className="intake-range"
                          type="range"
                          min="0"
                          max="10"
                          step="1"
                          aria-valuetext={`${checkinPain} / 10`}
                          value={checkinPain}
                          onChange={(event) => setCheckinPain(Number(event.target.value))}
                        />
                        <span className="intake-range-labels" aria-hidden="true"><span>0</span><span>10</span></span>
                      </div>
                      <div className="intake-field">
                        <span id={difficultyLabelId}>{copy("difficultyAfter")}</span>
                        <ThemeSelect value={String(checkinDifficulty)} ariaLabel={copy("difficultyAfter")} ariaLabelledBy={difficultyLabelId} placeholder={copy("chooseDifficulty")} onChange={(value) => setCheckinDifficulty(Number(value))} options={[
                          { value: "1", label: copy("difficultyEasy") }, { value: "2", label: copy("difficultyOkay") }, { value: "4", label: copy("difficultyHard") },
                        ]} />
                      </div>
                    </div>
                    {checkinError && <p className="intake-stop" role="alert">{copy("intakeStorageError")}</p>}
                    {checkinRequired && <p className="intake-stop" role="alert">{copy("checkinRequired")}</p>}
                    <div className="button-row session-checkin-actions">
                      <button className="quiet-button" type="button" onClick={() => { setCheckinDismissed(true); setCheckinRequired(false); document.getElementById("summary-title")?.focus(); }}>{copy("skipCheckin")}</button>
                      <button className="primary-button" type="button" onClick={() => void saveCheckin()} disabled={checkinSaving || checkinDifficulty === ""}>{checkinSaving ? copy("intakeSaving") : copy("saveCheckin")} <ArrowRight size={18} aria-hidden="true" /></button>
                    </div>
                  </div>
                ) : checkinSaved ? <p className="checkin-saved" role="status">{copy("checkinSaved")}</p> : null)}
                {session.historySyncError && <p className="intake-stop mb-4" role="status">{copy("historySyncWarning")}</p>}
                {reportError && <p className="intake-stop mb-4" role="alert">{copy("reportCreateError")}</p>}
                <div className="summary-grid">
                  <div className="surface summary-card"><div className="metric-label">{copy("trueReps")}</div><div className="metric-value text-[#79ba94]">{session.summary.trueReps}</div></div>
                  <div className="surface summary-card"><div className="metric-label">{copy("blockedReps")}</div><div className="metric-value text-[#e5908d]">{session.summary.blockedReps}</div></div>
                  <div className="surface summary-card"><div className="metric-label">{copy("formScore")}</div><div className="metric-value">{session.summary.formScore}<span className="text-xl text-[#bac4cc]">%</span></div></div>
                  <div className="surface summary-card"><div className="metric-label">{copy("bestAngle")}</div><div className="metric-value">{session.summary.maxPainFreeAngle}°</div></div>
                </div>
                <div className="section-gap"><LeanChart values={session.leanHistory} label={copy("lean")} /></div>
                <div className="step-footer print:hidden">
                  <span className="quiet text-sm">{safeFormatDateTime(session.summary.startedAt, language === "ta" ? "ta-IN" : "en-IN")} · {copy("reportNotice")}</span>
                  <div className="button-row">
                    <button className="secondary-button" type="button" onClick={() => void downloadPdf()} disabled={creatingReport}><DownloadSimple size={19} aria-hidden="true" /> {creatingReport ? (language === "ta" ? "தயாராகிறது…" : "Preparing…") : copy("downloadReport")}</button>
                    <button className="primary-button" type="button" disabled={needsCheckinOnSummary} onClick={() => { session.resetSession(); void beginSetup(); }}>{copy("newSession")} <ArrowRight size={19} aria-hidden="true" /></button>
                  </div>
                </div>
              </section>
            )}

            {screen === "summary" && !session.summary && (
              <section className="flex flex-1 flex-col justify-center" aria-labelledby="summary-title"><ScreenHeading id="summary-title" eyebrow={copy("navReport")} title={copy("summaryTitle")} description={copy("reportEmpty")} /><button className="primary-button w-fit" type="button" onClick={() => void beginSetup()}>{copy("startSession")} <ArrowRight size={18} aria-hidden="true" /></button></section>
            )}

            {screen === "history" && (
              <section className="flex flex-1 flex-col" aria-labelledby="history-title">
                <ScreenHeading id="history-title" eyebrow={copy("navHistory")} title={copy("historyTitle")} description={copy("historyLead")} />
                {(session.history.length > 0 || patientProfile) && (
                  <div className="history-toolbar print:hidden">
                    {session.history.length > 0 && (
                      <>
                        <label className="history-search-field">
                          <MagnifyingGlass size={17} className="history-search-icon" aria-hidden="true" />
                          <input
                            ref={historySearchInputRef}
                            type="search"
                            className="history-search-input"
                            value={historyQuery}
                            onChange={(event) => setHistoryQuery(event.target.value)}
                            placeholder={language === "ta" ? "பயிற்சி அல்லது குறிப்புகளைத் தேடு…" : "Search sessions by exercise, mode, or note…"}
                            aria-label={language === "ta" ? "பயிற்சி வரலாற்றைத் தேடு" : "Search session history"}
                          />
                        </label>
                        {trimmedHistoryQuery && (
                          <button
                            type="button"
                            className="quiet-button"
                            onClick={() => {
                              setHistoryQuery("");
                              historySearchInputRef.current?.focus();
                            }}
                          >
                            {language === "ta" ? "அழி" : "Clear"}
                          </button>
                        )}
                      </>
                    )}
                    {patientProfile && (
                      <button className="secondary-button" type="button" onClick={() => void downloadProgressPdf()} disabled={creatingReport}>
                        <DownloadSimple size={18} aria-hidden="true" /> {creatingReport ? (language === "ta" ? "தயாராகிறது…" : "Preparing…") : copy("downloadProgress")}
                      </button>
                    )}
                  </div>
                )}
                <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
                  {trimmedHistoryQuery && !searchingHistory
                    ? (visibleHistory.length === 1
                      ? copy("sessionsFoundSingle")
                      : `${visibleHistory.length} ${copy("sessionsFoundPlural")}`)
                    : ""}
                </div>
                {reportError && <p className="intake-stop mb-4" role="alert">{copy("reportCreateError")}</p>}
                {session.historySyncError && <p className="intake-stop mb-4" role="status">{copy("historySyncWarning")}</p>}
                <div className="surface history-trend">
                  <div><span className="eyebrow">{copy("trendTitle")} · {exerciseName(trendExercise, language)}</span><strong>{copy(trendKey)}</strong><p>{copy("trendNote")}</p></div>
                </div>
                {visibleHistory.length ? (
                  <div className="surface overflow-hidden">
                    <table className="history-table">
                      <thead>
                        <tr className="history-row history-row-head text-xs font-extrabold uppercase tracking-wider text-[#91a3b2]">
                          <th scope="col">{copy("historySessionColumn")}</th>
                          <th scope="col">{copy("trueReps")}</th>
                          <th scope="col">{copy("blockedReps")}</th>
                          <th scope="col">{copy("formScore")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleHistory.map((item) => (
                          <tr key={item.id} className="history-row">
                            <td className="min-w-0">
                              <div className="truncate font-bold">{modeName(item.mode, language)} · {exerciseName(item.exercise, language)}</div>
                              <div className="mt-1 text-xs text-[#bac4cc]">{safeFormatDate(item.startedAt, language === "ta" ? "ta-IN" : "en-IN")}</div>
                            </td>
                            <td><strong className="text-[#79ba94]">{item.trueReps}</strong></td>
                            <td><strong className="text-[#e5908d]">{item.blockedReps}</strong></td>
                            <td><strong>{item.formScore}%</strong></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : session.history.length > 0 ? (
                  <div className="surface p-6 text-sm text-[#bac4cc]" role="status">
                    {searchingHistory
                      ? (language === "ta" ? "தேடுகிறது…" : "Searching sessions…")
                      : (language === "ta" ? "பொருந்தும் பயிற்சிகள் இல்லை." : "No sessions matched your search.")}
                  </div>
                ) : (
                  <div className="surface history-empty">
                    <div className="choice-icon size-12"><ClockCounterClockwise size={23} /></div>
                    <div className="history-empty-copy"><h2>{copy("noHistory")}</h2><p>{copy("historyLead")}</p></div>
                    <button className="primary-button" type="button" onClick={() => void beginSetup()}>{copy("start")} <ArrowRight size={19} /></button>
                  </div>
                )}
              </section>
            )}
          </div>
        </main>
      </div>
      <MobileNavigation active={activeNavigation} language={language} onNavigate={(value) => void navigate(value)} />
    </div>
  );
}
