import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Calibration, Exercise, Light, MessageKey, Mode, PoseFrame, RepEvent, SessionSummary, Side } from "../../types";
import { Calibrator } from "../../core/calibration";
import { computeFeatures } from "../../core/features";
import { createPose } from "../../core/pose";
import { summarizeReps } from "../../core/summary";
import { PRESETS } from "../../core/thresholds";
import { RepTracker } from "../../core/stateMachine";
import { playCue } from "../audio";
import type { Language } from "../i18n";
import { listSessions, saveSession } from "../../storage/history";
import type { PatientProfile, SessionCheckin } from "../../storage/patient";
import { supabase } from "../../lib/supabase";
import { makePatientPlan } from "../patientPlan";

export type CameraStatus = "idle" | "requesting" | "ready" | "denied" | "missing" | "error";
export type { Exercise, Light, Mode, Side } from "../../types";

const HISTORY_KEY = "neuroalign.session-history.v1";
type ClassifierModule = typeof import("../../ml/classifier");
let classifierPromise: Promise<ClassifierModule> | null = null;

function loadClassifier(): Promise<ClassifierModule> {
  classifierPromise ??= import("../../ml/classifier").catch((error: unknown) => {
    classifierPromise = null;
    throw error;
  });
  return classifierPromise;
}

const POSE_CONNECTIONS = [
  [7, 8], [7, 11], [8, 12], [11, 12], [11, 13], [13, 15],
  [12, 14], [14, 16], [11, 23], [12, 24], [23, 24],
] as const;

function drawPoseOverlay(canvas: HTMLCanvasElement | null, video: HTMLVideoElement, frame: PoseFrame | null, enabled: boolean) {
  if (!canvas) return;
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) return;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, width, height);
  if (!enabled || !frame) return;

  const points = frame.image;
  const visible = (index: number) => {
    const point = points[index];
    return point && point.visibility >= 0.45 ? point : undefined;
  };

  context.save();
  context.strokeStyle = "rgba(91, 199, 244, 0.92)";
  context.lineWidth = Math.max(3, width / 360);
  context.lineCap = "round";
  context.lineJoin = "round";
  context.shadowColor = "rgba(91, 199, 244, 0.5)";
  context.shadowBlur = Math.max(4, width / 180);
  for (const [from, to] of POSE_CONNECTIONS) {
    const start = visible(from);
    const end = visible(to);
    if (!start || !end) continue;
    context.beginPath();
    context.moveTo(start.x * width, start.y * height);
    context.lineTo(end.x * width, end.y * height);
    context.stroke();
  }

  context.shadowBlur = Math.max(3, width / 240);
  context.fillStyle = "#e9fbff";
  for (const index of [7, 8, 11, 12, 13, 14, 15, 16, 23, 24]) {
    const point = visible(index);
    if (!point) continue;
    context.beginPath();
    context.arc(point.x * width, point.y * height, Math.max(4, width / 220), 0, Math.PI * 2);
    context.fill();
  }
  context.restore();
}

function readHistory(key: string | null): SessionSummary[] {
  if (!key) return [];
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(value) ? (value as SessionSummary[]) : [];
  } catch {
    return [];
  }
}

interface ReachSample { angle: number; at: number }
const REACH_REST_SAMPLES = 8;
const REACH_STABLE_WINDOW = 7;
const REACH_MIN_LIFT_DEGREES = 6;

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Highest median from a short continuous window, excluding resting pose and isolated spikes. */
function stableReachEstimate(samples: ReachSample[]): number {
  if (samples.length < REACH_REST_SAMPLES + REACH_STABLE_WINDOW) return 0;
  const restingAngle = median(samples.slice(0, REACH_REST_SAMPLES).map((sample) => sample.angle));
  const activeSamples = samples.slice(REACH_REST_SAMPLES);
  let highestStableAngle = 0;
  for (let end = REACH_STABLE_WINDOW; end <= activeSamples.length; end++) {
    const window = activeSamples.slice(end - REACH_STABLE_WINDOW, end);
    if (window[window.length - 1].at - window[0].at > 650) continue;
    const stableAngle = median(window.map((sample) => sample.angle));
    if (stableAngle - restingAngle >= REACH_MIN_LIFT_DEGREES) {
      highestStableAngle = Math.max(highestStableAngle, stableAngle);
    }
  }
  return Math.round(highestStableAngle);
}

export function useSession(config: { mode: Mode; exercise: Exercise; side: Side; language: Language; maxTargetAngle?: number; baselineAngle?: number; patientProfile?: PatientProfile | null; checkins?: SessionCheckin[] }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const poseOverlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const posePromiseRef = useRef<ReturnType<typeof createPose> | null>(null);
  const calibratorRef = useRef<Calibrator | null>(null);
  const calibrationRef = useRef<Calibration | null>(null);
  const trackerRef = useRef<RepTracker | null>(null);
  const repsRef = useRef<RepEvent[]>([]);
  const summaryRef = useRef<SessionSummary | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const sessionGenerationRef = useRef(0);
  const historyKeyRef = useRef<string | null>(null);
  const reachStartedAtRef = useRef(0);
  const reachAngleSamplesRef = useRef<ReachSample[]>([]);
  const lastReachUiUpdateAtRef = useRef(0);
  const movementStartRef = useRef<{ x: number; y: number; shoulderWidth: number; outwardSign: number } | null>(null);
  const completedSetsRef = useRef(0);
  const repsInSetRef = useRef(0);
  const restUntilRef = useRef(0);
  const maxOutwardRef = useRef(0);
  const attemptMismatchRef = useRef(false);
  const armAtRestRef = useRef(true);
  const resetAngleRef = useRef(20);
  const startedAtRef = useRef(0);
  const lastUiUpdateAtRef = useRef(0);
  const showPoseOverlayRef = useRef(true);
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>("idle");
  const [cameraFacingMode, setCameraFacingMode] = useState<"user" | "environment">(() => typeof window !== "undefined" && window.matchMedia("(max-width: 768px)").matches ? "environment" : "user");
  const [poseOverlayEnabled, setPoseOverlayEnabled] = useState(true);
  const [cameraError, setCameraError] = useState<"cameraBlocked" | "cameraMissing" | "cameraError" | "visionError">("cameraError");
  const [visionError, setVisionError] = useState(false);
  const [calibrating, setCalibrating] = useState(false);
  const [calibrationProgress, setCalibrationProgress] = useState(0);
  const [calibrationReady, setCalibrationReady] = useState(false);
  const [measuringReach, setMeasuringReach] = useState(false);
  const [reachProgress, setReachProgress] = useState(0);
  const [measuredReach, setMeasuredReach] = useState(0);
  const [reachReady, setReachReady] = useState(false);
  const [exerciseMismatch, setExerciseMismatch] = useState(false);
  const [completedSets, setCompletedSets] = useState(0);
  const [repsInSet, setRepsInSet] = useState(0);
  const [restSecondsLeft, setRestSecondsLeft] = useState(0);
  const [doseComplete, setDoseComplete] = useState(false);
  const [targetAngle, setTargetAngle] = useState(PRESETS[config.mode][config.exercise].targetAngle);
  const [historySyncError, setHistorySyncError] = useState(false);
  const [modelStatus, setModelStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  const [latestModelLabel, setLatestModelLabel] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [phase, setPhase] = useState("ready");
  const [light, setLight] = useState<Light>("green");
  const [message, setMessage] = useState<MessageKey>("good_form");
  const [trueReps, setTrueReps] = useState(0);
  const [blockedReps, setBlockedReps] = useState(0);
  const [armAngle, setArmAngle] = useState(0);
  const [reps, setReps] = useState<RepEvent[]>([]);
  const [leanHistory, setLeanHistory] = useState<number[]>([]);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [history, setHistory] = useState<SessionSummary[]>([]);
  const [audioWarning, setAudioWarning] = useState(false);
  const patientPlan = useMemo(() => makePatientPlan({
    profile: config.patientProfile ?? null,
    measuredReach: measuredReach || config.baselineAngle || 0,
    mode: config.mode,
    exercise: config.exercise,
    history,
    checkins: config.checkins ?? [],
  }), [config.baselineAngle, config.checkins, config.exercise, config.mode, config.patientProfile, history, measuredReach]);

  const attachVideo = useCallback((node: HTMLVideoElement | null) => {
    videoRef.current = node;
    if (node && streamRef.current) {
      node.srcObject = streamRef.current;
      void node.play().catch(() => undefined);
    }
  }, []);

  const attachPoseOverlay = useCallback((node: HTMLCanvasElement | null) => {
    poseOverlayCanvasRef.current = node;
  }, []);

  const togglePoseOverlay = useCallback(() => {
    setPoseOverlayEnabled((enabled) => {
      showPoseOverlayRef.current = !enabled;
      return !enabled;
    });
  }, []);

  async function playFeedbackCue(key: MessageKey) {
    const result = await playCue(config.language, key);
    if (config.language === "ta" && result === "unavailable") setAudioWarning(true);
    else if (result === "played") setAudioWarning(false);
  }

  async function startCamera(facingMode = cameraFacingMode): Promise<boolean> {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraStatus("missing");
      setCameraError("cameraMissing");
      return false;
    }

    setCameraStatus("requesting");
    setVisionError(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = stream;
      const actualFacingMode = stream.getVideoTracks()[0]?.getSettings().facingMode;
      if (actualFacingMode === "user" || actualFacingMode === "environment") setCameraFacingMode(actualFacingMode);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraStatus("ready");
      return true;
    } catch (error) {
      const name = error instanceof DOMException ? error.name : "";
      if (name === "NotAllowedError" || name === "SecurityError") {
        setCameraStatus("denied");
        setCameraError("cameraBlocked");
      } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        setCameraStatus("missing");
        setCameraError("cameraMissing");
      } else {
        setCameraStatus("error");
        setCameraError("cameraError");
      }
      return false;
    }
  }

  async function switchCamera(): Promise<boolean> {
    const nextFacingMode = cameraFacingMode === "environment" ? "user" : "environment";
    return startCamera(nextFacingMode);
  }

  function startCalibration() {
    if (cameraStatus !== "ready" || !streamRef.current) return false;
    calibrationRef.current = null;
    calibratorRef.current = new Calibrator();
    setCalibrationProgress(0);
    setCalibrationReady(false);
    // Keep the first-visit baseline for comparison, but require a fresh range
    // check before every session so today's plan uses today's comfortable reach.
    setReachReady(false);
    setMeasuredReach(0);
    setReachProgress(0);
    setVisionError(false);
    setCalibrating(true);
    void loadClassifier().then(() => setModelStatus("ready")).catch(() => setModelStatus("unavailable"));
    return true;
  }

  function startReachAssessment() {
    if (!calibrationRef.current || cameraStatus !== "ready" || !streamRef.current) return false;
    reachStartedAtRef.current = performance.now();
    reachAngleSamplesRef.current = [];
    lastReachUiUpdateAtRef.current = 0;
    setMeasuredReach(0);
    setReachProgress(0);
    setReachReady(false);
    setVisionError(false);
    setMeasuringReach(true);
    return true;
  }

  function stopCamera() {
    setCalibrating(false);
    setMeasuringReach(false);
    setRunning(false);
    restUntilRef.current = 0;
    setRestSecondsLeft(0);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraStatus("idle");
  }

  function applyModelLabel(rep: RepEvent, label: string, runGeneration: number) {
    if (sessionGenerationRef.current !== runGeneration) return;
    if (label === "unknown") {
      setModelStatus("unavailable");
      return;
    }
    const labeledRep = { ...rep, mlLabel: label };
    repsRef.current = repsRef.current.map((item) => item.index === rep.index ? labeledRep : item);
    setReps(repsRef.current);
    setLatestModelLabel(label);

    const currentSummary = summaryRef.current;
    if (!currentSummary || currentSummary.id !== sessionIdRef.current) return;
    const updatedSummary = { ...currentSummary, reps: currentSummary.reps.map((item) => item.index === rep.index ? labeledRep : item) };
    summaryRef.current = updatedSummary;
    setSummary(updatedSummary);
    const historyKey = historyKeyRef.current;
    const updatedHistory = readHistory(historyKey).map((item) => item.id === updatedSummary.id ? updatedSummary : item);
    try { if (historyKey) localStorage.setItem(historyKey, JSON.stringify(updatedHistory)); } catch { /* keep in-memory history */ }
    setHistory((items) => items.map((item) => item.id === updatedSummary.id ? updatedSummary : item));
    void saveSession(updatedSummary).catch(() => setHistorySyncError(true));
  }

  function createTracker(runGeneration: number, sessionTarget: number) {
    const preset = PRESETS[config.mode][config.exercise];
    return new RepTracker({ ...preset, targetAngle: sessionTarget, resetAngle: resetAngleRef.current }, (rep) => {
      if (attemptMismatchRef.current) {
        setExerciseMismatch(true);
        return;
      }
      repsRef.current = [...repsRef.current, rep];
      setReps(repsRef.current);
      void loadClassifier().then(({ predictRep }) => {
        if (sessionGenerationRef.current !== runGeneration) return;
        applyModelLabel(rep, predictRep(rep).label, runGeneration);
      }).catch(() => setModelStatus("unavailable"));
      if (!rep.valid) {
        setBlockedReps((count) => count + 1);
        void playFeedbackCue("rep_blocked");
        return;
      }
      setTrueReps((count) => count + 1);
      const nextRepCount = repsInSetRef.current + 1;
      if (nextRepCount >= patientPlan!.reps) {
        repsInSetRef.current = 0;
        setRepsInSet(0);
        const nextSetCount = completedSetsRef.current + 1;
        completedSetsRef.current = nextSetCount;
        setCompletedSets(nextSetCount);
        if (nextSetCount >= patientPlan!.sets) {
          setDoseComplete(true);
          setRunning(false);
        } else {
          restUntilRef.current = Date.now() + patientPlan!.restSeconds * 1000;
          setRestSecondsLeft(patientPlan!.restSeconds);
        }
      } else {
        repsInSetRef.current = nextRepCount;
        setRepsInSet(nextRepCount);
      }
      void playFeedbackCue("rep_counted");
    });
  }

  function startSession() {
    if (!calibrationRef.current || !calibrationReady || !reachReady || measuringReach || !streamRef.current || cameraStatus !== "ready" || patientPlan?.status !== "ready" || !patientPlan.exercises.includes(config.exercise)) return false;
    startedAtRef.current = Date.now();
    sessionGenerationRef.current += 1;
    const runGeneration = sessionGenerationRef.current;
    sessionIdRef.current = null;
    summaryRef.current = null;
    setLatestModelLabel(null);
    lastUiUpdateAtRef.current = 0;
    repsRef.current = [];
    setTrueReps(0);
    setBlockedReps(0);
    setArmAngle(0);
    setReps([]);
    setLeanHistory([]);
    setSummary(null);
    setPhase("ready");
    setLight("green");
    setMessage("good_form");
    const preset = PRESETS[config.mode][config.exercise];
    const personalCap = config.maxTargetAngle ?? preset.targetAngle;
    const safeObservedCap = Math.max(1, Math.min(measuredReach, personalCap));
    const sessionTarget = Math.min(patientPlan.targetAngle, safeObservedCap);
    resetAngleRef.current = Math.min(PRESETS[config.mode][config.exercise].resetAngle, Math.max(2, sessionTarget * 0.4));
    setTargetAngle(sessionTarget);
    movementStartRef.current = null;
    maxOutwardRef.current = 0;
    attemptMismatchRef.current = false;
    armAtRestRef.current = true;
    setExerciseMismatch(false);
    completedSetsRef.current = 0;
    repsInSetRef.current = 0;
    restUntilRef.current = 0;
    setCompletedSets(0);
    setRepsInSet(0);
    setRestSecondsLeft(0);
    setDoseComplete(false);
    trackerRef.current = createTracker(runGeneration, sessionTarget);
    setRunning(true);
    return true;
  }

  function finishSession() {
    setRunning(false);
    restUntilRef.current = 0;
    setRestSecondsLeft(0);
    setLight("green");
    setPhase("complete");
    const completedReps = repsRef.current;
    const derived = summarizeReps(completedReps);
    const nextSummary: SessionSummary = {
      id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}`,
      startedAt: startedAtRef.current || Date.now(),
      mode: config.mode,
      exercise: config.exercise,
      lang: config.language,
      reps: completedReps,
      ...derived,
    };
    setSummary(nextSummary);
    summaryRef.current = nextSummary;
    sessionIdRef.current = nextSummary.id;
    const historyKey = historyKeyRef.current;
    const updatedHistory = [nextSummary, ...readHistory(historyKey)].slice(0, 30);
    try {
      if (historyKey) localStorage.setItem(historyKey, JSON.stringify(updatedHistory));
    } catch {
      // Keep the in-memory summary available if local storage is unavailable.
    }
    setHistory(updatedHistory);
    setHistorySyncError(false);
    void saveSession(nextSummary).then(() => listSessions()).then((saved) => {
      setHistory(saved);
    }).catch(() => {
      setHistorySyncError(true);
    });
  }

  function resetSession() {
    sessionGenerationRef.current += 1;
    summaryRef.current = null;
    sessionIdRef.current = null;
    setRunning(false);
    setDoseComplete(false);
    completedSetsRef.current = 0;
    repsInSetRef.current = 0;
    restUntilRef.current = 0;
    setCompletedSets(0);
    setRepsInSet(0);
    setRestSecondsLeft(0);
    setSummary(null);
    setPhase("ready");
    setLight("green");
    setArmAngle(0);
    repsRef.current = [];
    trackerRef.current = null;
  }

  useEffect(() => {
    let cancelled = false;
    let generation = 0;
    const loadAccountHistory = async () => {
      const run = ++generation;
      if (!supabase) {
        historyKeyRef.current = null;
        setHistory([]);
        return;
      }
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        const userId = data.session?.user.id;
        const key = userId ? `${HISTORY_KEY}.${userId}` : null;
        historyKeyRef.current = key;
        if (!userId) {
          setHistory([]);
          return;
        }
        const local = readHistory(key);
        const saved = await listSessions();
        if (cancelled || run !== generation) return;
        const byId = new Map([...saved, ...local].map((item) => [item.id, item]));
        const merged = [...byId.values()].sort((a, b) => b.startedAt - a.startedAt).slice(0, 100);
        setHistory(merged);
        try { localStorage.setItem(key!, JSON.stringify(merged.slice(0, 30))); } catch { /* session remains available in state */ }
      } catch {
        if (!cancelled && run === generation) setHistory(readHistory(historyKeyRef.current));
      }
    };
    void loadAccountHistory();
    const subscription = supabase?.auth.onAuthStateChange(() => {
      // Defer Supabase calls until after its auth callback returns.
      window.setTimeout(() => { void loadAccountHistory(); }, 0);
    }).data.subscription;
    return () => {
      cancelled = true;
      subscription?.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (cameraStatus !== "ready") return;
    let cancelled = false;
    let frameId = 0;

    async function beginFrameLoop() {
      try {
        posePromiseRef.current ??= createPose();
        const pose = await posePromiseRef.current;
        if (cancelled) return;

        const processFrame = (timestamp: number) => {
          if (cancelled) return;
          const video = videoRef.current;
          if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
            const frame = pose.detect(video, timestamp);
            drawPoseOverlay(poseOverlayCanvasRef.current, video, frame, showPoseOverlayRef.current);
            if (frame && calibrating && !calibrationRef.current && calibratorRef.current) {
              const result = calibratorRef.current.push(frame, config.side);
              const progress = Math.round(result.progress * 100);
              setCalibrationProgress((current) => current === progress ? current : progress);
              if (result.done && result.cal) {
                calibrationRef.current = result.cal;
                setCalibrationReady(true);
                setCalibrating(false);
              }
            }

            if (measuringReach && calibrationRef.current) {
              if (frame) {
                const features = computeFeatures(frame, calibrationRef.current);
                if (features.visible && Number.isFinite(features.armAngle)) {
                  reachAngleSamplesRef.current.push({ angle: features.armAngle, at: timestamp });
                }
              }
              const elapsed = timestamp - reachStartedAtRef.current;
              const progress = Math.min(100, Math.round((elapsed / 10_000) * 100));
              setReachProgress((current) => current === progress ? current : progress);
              if (timestamp - lastReachUiUpdateAtRef.current >= 120 && reachAngleSamplesRef.current.length >= REACH_REST_SAMPLES + REACH_STABLE_WINDOW) {
                lastReachUiUpdateAtRef.current = timestamp;
                setMeasuredReach(stableReachEstimate(reachAngleSamplesRef.current));
              }
              if (elapsed >= 10_000) {
                const angle = stableReachEstimate(reachAngleSamplesRef.current);
                setMeasuredReach(angle);
                setReachReady(angle > 0);
                setMeasuringReach(false);
                if (angle <= 0) setVisionError(true);
              }
            }

            if (frame && running && calibrationRef.current && trackerRef.current) {
              if (restUntilRef.current > 0) {
                const remaining = Math.max(0, Math.ceil((restUntilRef.current - Date.now()) / 1000));
                if (remaining > 0) {
                  setRestSecondsLeft((current) => current === remaining ? current : remaining);
                  setPhase("rest");
                  setLight("green");
                  frameId = window.requestAnimationFrame(processFrame);
                  return;
                }
                restUntilRef.current = 0;
                setRestSecondsLeft(0);
                trackerRef.current = createTracker(sessionGenerationRef.current, targetAngle);
                armAtRestRef.current = true;
                movementStartRef.current = null;
              }
              const features = computeFeatures(frame, calibrationRef.current);
              const shoulderIndex = config.side === "left" ? 11 : 12;
              const wristIndex = config.side === "left" ? 15 : 16;
              const shoulder = frame.image[shoulderIndex];
              const wrist = frame.image[wristIndex];
              const leftShoulder = frame.image[11];
              const rightShoulder = frame.image[12];
              if (shoulder?.visibility >= 0.5 && wrist?.visibility >= 0.5 && leftShoulder?.visibility >= 0.5 && rightShoulder?.visibility >= 0.5) {
                if (armAtRestRef.current && features.armAngle > resetAngleRef.current + 4) {
                  armAtRestRef.current = false;
                  maxOutwardRef.current = 0;
                  attemptMismatchRef.current = false;
                  setExerciseMismatch(false);
                }
                if (!armAtRestRef.current && movementStartRef.current) {
                  const start = movementStartRef.current;
                  const outward = Math.max(0, ((wrist.x - start.x) * start.outwardSign) / start.shoulderWidth);
                  maxOutwardRef.current = Math.max(maxOutwardRef.current, outward);
                  const vertical = Math.max(0, (start.y - wrist.y) / start.shoulderWidth);
                  if (config.exercise === "front_raise" && features.armAngle >= 35 && outward >= 0.32 && outward >= vertical * 0.45) {
                    attemptMismatchRef.current = true;
                    setExerciseMismatch(true);
                  } else if (config.exercise === "side_raise" && features.armAngle >= Math.max(35, targetAngle * 0.6) && maxOutwardRef.current < 0.18) {
                    attemptMismatchRef.current = true;
                    setExerciseMismatch(true);
                  }
                }
              }
              const update = trackerRef.current.update(features);
              if (update.message) {
                setMessage(update.message);
                if (!(["rep_counted", "rep_blocked"] as MessageKey[]).includes(update.message)) {
                  void playFeedbackCue(update.message);
                }
              }
              if (timestamp - lastUiUpdateAtRef.current >= 120) {
                lastUiUpdateAtRef.current = timestamp;
                setArmAngle(Math.round(features.armAngle));
                setPhase(update.phase.toLowerCase());
                setLight(update.light);
                if (features.visible) {
                  setLeanHistory((points) => [...points.slice(-29), Math.abs(features.trunkLean)]);
                }
              }
              if (features.armAngle <= resetAngleRef.current + 4
                && shoulder?.visibility >= 0.5 && wrist?.visibility >= 0.5
                && leftShoulder?.visibility >= 0.5 && rightShoulder?.visibility >= 0.5) {
                const midpoint = (leftShoulder.x + rightShoulder.x) / 2;
                movementStartRef.current = {
                  x: wrist.x,
                  y: wrist.y,
                  shoulderWidth: Math.max(0.001, Math.abs(rightShoulder.x - leftShoulder.x)),
                  outwardSign: shoulder.x < midpoint ? -1 : 1,
                };
                armAtRestRef.current = true;
                maxOutwardRef.current = 0;
                attemptMismatchRef.current = false;
              }
            }
          }
          frameId = window.requestAnimationFrame(processFrame);
        };

        frameId = window.requestAnimationFrame(processFrame);
      } catch {
        if (cancelled) return;
        posePromiseRef.current = null;
        setVisionError(true);
        setCameraError("visionError");
        setCalibrating(false);
        setRunning(false);
      }
    }

    void beginFrameLoop();
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frameId);
    };
  }, [calibrating, cameraStatus, config.exercise, config.language, config.mode, config.side, measuringReach, running, targetAngle]);

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  return {
    attachVideo,
    attachPoseOverlay,
    poseOverlayEnabled,
    togglePoseOverlay,
    cameraStatus,
    cameraFacingMode,
    switchCamera,
    cameraError,
    visionError,
    calibrating,
    calibrationProgress,
    calibrationReady,
    measuringReach,
    reachProgress,
    measuredReach,
    reachReady,
    exerciseMismatch,
    patientPlan,
    audioWarning,
    completedSets,
    repsInSet,
    restSecondsLeft,
    doseComplete,
    targetAngle,
    historySyncError,
    modelStatus,
    latestModelLabel,
    startCamera,
    startCalibration,
    startReachAssessment,
    stopCamera,
    running,
    phase,
    light,
    message,
    trueReps,
    blockedReps,
    armAngle,
    reps,
    leanHistory,
    summary,
    history,
    startSession,
    finishSession,
    resetSession,
  };
}
