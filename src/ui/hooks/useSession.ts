"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Calibration, Exercise, Light, MessageKey, Mode, PoseFrame, RepEvent, SessionSummary, Side } from "../../types";
import { Calibrator } from "../../core/calibration";
import { computeFeatures, resetFeatureSmoothing } from "../../core/features";
import { getCalibrationMeta } from "../../core/frameContext";
import { summarizeReps } from "../../core/summary";
import { PRESETS } from "../../core/thresholds";
import { RepTracker } from "../../core/stateMachine";
import { playCue, type CueKey } from "../audio";
import type { Language } from "../i18n";
import { listSessions, saveSession } from "../../storage/history";
import type { PatientProfile, SessionCheckin } from "../../storage/patient";
import { apiClient } from "../../lib/apiClient";
import { supabase } from "../../lib/supabase";
import { makePatientPlan } from "../patientPlan";
import {
  detectArmSelectionIssue,
  detectRaiseDirectionMismatch,
  isSelectedArmVisible,
  REACH_REST_SAMPLES,
  REACH_STABLE_WINDOW,
  resolveDisplayModelLabel,
  stableReachEstimate,
  type ArmSelectionIssue,
  type ReachSample,
} from "../../core/poseLogic";

export type CameraStatus = "idle" | "requesting" | "ready" | "denied" | "missing" | "error";
export type FramingStatus = "good" | "top_clipped" | "hips_missing" | "turn_to_camera" | "no_person";
export type { Exercise, Light, Mode, Side } from "../../types";

const HISTORY_KEY = "neuroalign.session-history.v1";
type PoseModule = typeof import("../../core/pose");
type PoseDetector = Awaited<ReturnType<PoseModule["createPose"]>>;
type ClassifierModule = typeof import("../../ml/classifier");

let poseModulePromise: Promise<PoseModule> | null = null;
let classifierPromise: Promise<ClassifierModule> | null = null;

function loadPoseModule(): Promise<PoseModule> {
  poseModulePromise ??= import("../../core/pose").catch((error: unknown) => {
    poseModulePromise = null;
    throw error;
  });
  return poseModulePromise;
}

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

const OVERLAY_JOINTS = [7, 8, 11, 12, 13, 14, 15, 16, 23, 24] as const;
const OVERLAY_HOLD_MS = 220;
const OVERLAY_SMOOTH_ALPHA = 0.55;

interface OverlayPoint {
  x: number;
  y: number;
  visibility: number;
  seenAt: number;
}

type OverlayCache = Map<number, OverlayPoint>;

function drawPoseOverlay(
  canvas: HTMLCanvasElement | null,
  video: HTMLVideoElement,
  frame: PoseFrame | null,
  enabled: boolean,
  cache: OverlayCache,
  nowMs: number,
) {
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
  if (!enabled) {
    cache.clear();
    return;
  }

  if (frame) {
    for (const index of OVERLAY_JOINTS) {
      const point = frame.image[index];
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
      if (point.visibility < 0.35) continue;
      const prev = cache.get(index);
      if (prev && nowMs - prev.seenAt <= OVERLAY_HOLD_MS) {
        cache.set(index, {
          x: prev.x + OVERLAY_SMOOTH_ALPHA * (point.x - prev.x),
          y: prev.y + OVERLAY_SMOOTH_ALPHA * (point.y - prev.y),
          visibility: point.visibility,
          seenAt: nowMs,
        });
      } else {
        cache.set(index, { x: point.x, y: point.y, visibility: point.visibility, seenAt: nowMs });
      }
    }
  }

  const visible = (index: number) => {
    const point = cache.get(index);
    if (!point || nowMs - point.seenAt > OVERLAY_HOLD_MS) return undefined;
    return point;
  };

  let hasAny = false;
  for (const index of OVERLAY_JOINTS) {
    if (visible(index)) {
      hasAny = true;
      break;
    }
  }
  if (!hasAny) return;

  context.save();
  context.strokeStyle = "rgba(91, 199, 244, 0.92)";
  context.lineWidth = Math.max(2.5, width / 240);
  context.lineCap = "round";
  context.lineJoin = "round";
  for (const [from, to] of POSE_CONNECTIONS) {
    const start = visible(from);
    const end = visible(to);
    if (!start || !end) continue;
    context.beginPath();
    context.moveTo(start.x * width, start.y * height);
    context.lineTo(end.x * width, end.y * height);
    context.stroke();
  }

  context.fillStyle = "#e9fbff";
  for (const index of OVERLAY_JOINTS) {
    const point = visible(index);
    if (!point) continue;
    context.beginPath();
    context.arc(point.x * width, point.y * height, Math.max(3.5, width / 170), 0, Math.PI * 2);
    context.fill();
  }
  context.restore();
}

function evaluateFraming(frame: PoseFrame | null): FramingStatus {
  if (!frame) return "no_person";
  const ls = frame.image[11];
  const rs = frame.image[12];
  if (!ls || !rs || ls.visibility < 0.5 || rs.visibility < 0.5) return "no_person";
  const nose = frame.image[0];
  const le = frame.image[7];
  const re = frame.image[8];
  const lh = frame.image[23];
  const rh = frame.image[24];
  const topY = Math.min(
    nose && nose.visibility >= 0.4 ? nose.y : 1,
    le && le.visibility >= 0.4 ? le.y : 1,
    re && re.visibility >= 0.4 ? re.y : 1,
  );
  if (topY < 0.1) return "top_clipped";
  if (!lh || !rh || lh.visibility < 0.45 || rh.visibility < 0.45 || lh.y > 0.96 || rh.y > 0.96) return "hips_missing";
  const torsoHeight = Math.abs((lh.y + rh.y) / 2 - (ls.y + rs.y) / 2);
  // Side-on framing hides the selected arm and makes left/right and raise direction unreliable.
  if (Math.abs(ls.x - rs.x) < Math.max(0.08, torsoHeight * 0.25)) return "turn_to_camera";
  return "good";
}

function isValidRepEvent(value: unknown): value is RepEvent {
  if (!value || typeof value !== "object") return false;
  const rep = value as Partial<RepEvent>;
  return (
    typeof rep.index === "number"
    && Number.isFinite(rep.t)
    && typeof rep.valid === "boolean"
    && Array.isArray(rep.reasons)
    && Number.isFinite(rep.peakArm)
    && Number.isFinite(rep.peakLean)
    && Number.isFinite(rep.peakShrug)
  );
}

function isValidSummary(value: unknown): value is SessionSummary {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<SessionSummary>;
  return (
    typeof item.id === "string"
    && item.id.length > 0
    && typeof item.startedAt === "number"
    && Number.isFinite(item.startedAt)
    && (item.mode === "stroke" || item.mode === "frozen" || item.mode === "gym")
    && (item.exercise === "front_raise" || item.exercise === "side_raise")
    && Array.isArray(item.reps)
    && item.reps.every(isValidRepEvent)
    && typeof item.trueReps === "number"
    && typeof item.blockedReps === "number"
    && typeof item.formScore === "number"
    && typeof item.maxPainFreeAngle === "number"
  );
}

function readHistory(key: string | null): SessionSummary[] {
  if (typeof window === "undefined" || !key) return [];
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.filter(isValidSummary);
  } catch {
    return [];
  }
}

const REP_TOAST_MS = 2_000;

export function useSession(config: { userId?: string; mode: Mode; exercise: Exercise; side: Side; language: Language; maxTargetAngle?: number; baselineAngle?: number; patientProfile?: PatientProfile | null; checkins?: SessionCheckin[] }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const poseOverlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraRequestIdRef = useRef(0);
  const posePromiseRef = useRef<Promise<PoseDetector> | null>(null);
  const poseInstanceRef = useRef<PoseDetector | null>(null);
  const calibratorRef = useRef<Calibrator | null>(null);
  const calibrationRef = useRef<Calibration | null>(null);
  const sessionCalibrationRef = useRef<Calibration | null>(null);
  const trackerRef = useRef<RepTracker | null>(null);
  const repsRef = useRef<RepEvent[]>([]);
  const completedRepNumberRef = useRef(0);
  const summaryRef = useRef<SessionSummary | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const sessionGenerationRef = useRef(0);
  const historyKeyRef = useRef<string | null>(config.userId ? `${HISTORY_KEY}.${config.userId}` : null);
  const reachStartedAtRef = useRef(0);
  const reachAngleSamplesRef = useRef<ReachSample[]>([]);
  const lastReachUiUpdateAtRef = useRef(0);
  const completedSetsRef = useRef(0);
  const repsInSetRef = useRef(0);
  const restUntilRef = useRef(0);
  const attemptMismatchRef = useRef(false);
  const mismatchFramesRef = useRef(0);
  const mismatchUntilRef = useRef(0);
  const wrongHandFramesRef = useRef(0);
  const wrongHandUntilRef = useRef(0);
  const wrongHandKindRef = useRef<ArmSelectionIssue | null>(null);
  const resetAngleRef = useRef(20);
  const startedAtRef = useRef(0);
  const lastUiUpdateAtRef = useRef(0);
  const lastLeanSampleAtRef = useRef(0);
  const lastRepCueUntilRef = useRef(0);
  const lastRepCueKeyRef = useRef<MessageKey>("good_form");
  const lastRepCueLightRef = useRef<Light>("green");
  const lastUiLightRef = useRef<Light>("green");
  const lastUiMessageRef = useRef<MessageKey>("good_form");
  const lastUiPhaseRef = useRef("ready");
  const showPoseOverlayRef = useRef(true);
  const overlayCacheRef = useRef<OverlayCache>(new Map());
  const lastVideoTimeRef = useRef(-1);

  const [cameraStatus, setCameraStatus] = useState<CameraStatus>("idle");
  const [cameraFacingMode, setCameraFacingMode] = useState<"user" | "environment">(() => typeof window !== "undefined" && window.matchMedia("(max-width: 768px)").matches ? "environment" : "user");
  const [poseOverlayEnabled, setPoseOverlayEnabled] = useState(true);
  const [cameraError, setCameraError] = useState<"cameraBlocked" | "cameraMissing" | "cameraError" | "visionError">("cameraError");
  const [framingStatus, setFramingStatus] = useState<FramingStatus>("no_person");
  const [visionError, setVisionError] = useState(false);
  const [calibrating, setCalibrating] = useState(false);
  const [calibrationProgress, setCalibrationProgress] = useState(0);
  const [calibrationReady, setCalibrationReady] = useState(false);
  const [calibrationHint, setCalibrationHint] = useState<"low_visibility" | "moved" | null>(null);
  const [measuringReach, setMeasuringReach] = useState(false);
  const [reachProgress, setReachProgress] = useState(0);
  const [measuredReach, setMeasuredReach] = useState(0);
  const [reachReady, setReachReady] = useState(false);
  const [exerciseMismatch, setExerciseMismatch] = useState(false);
  const [wrongHand, setWrongHand] = useState<ArmSelectionIssue | null>(null);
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
  const [armVisible, setArmVisible] = useState(false);
  const [reps, setReps] = useState<RepEvent[]>([]);
  const [leanHistory, setLeanHistory] = useState<number[]>([]);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [history, setHistory] = useState<SessionSummary[]>(() => readHistory(config.userId ? `${HISTORY_KEY}.${config.userId}` : null));
  const [audioWarning, setAudioWarning] = useState(false);

  const patientPlan = useMemo(() => makePatientPlan({
    profile: config.patientProfile ?? null,
    measuredReach: reachReady ? measuredReach : (config.baselineAngle || 0),
    mode: config.mode,
    exercise: config.exercise,
    history,
    checkins: config.checkins ?? [],
  }), [config.baselineAngle, config.checkins, config.exercise, config.mode, config.patientProfile, history, measuredReach, reachReady]);

  const configRef = useRef(config);
  configRef.current = config;
  const calibratingRef = useRef(calibrating);
  calibratingRef.current = calibrating;
  const measuringReachRef = useRef(measuringReach);
  measuringReachRef.current = measuringReach;
  const runningRef = useRef(running);
  runningRef.current = running;
  const targetAngleRef = useRef(targetAngle);
  targetAngleRef.current = targetAngle;
  const patientPlanRef = useRef(patientPlan);
  patientPlanRef.current = patientPlan;

  const attachVideo = useCallback((node: HTMLVideoElement | null) => {
    videoRef.current = node;
    lastVideoTimeRef.current = -1;
    if (node && streamRef.current) {
      if (node.srcObject !== streamRef.current) node.srcObject = streamRef.current;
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

  const playFeedbackCue = useCallback(async (key: CueKey) => {
    const result = await playCue(configRef.current.language, key);
    if (configRef.current.language === "ta" && result === "unavailable") setAudioWarning(true);
    else if (result === "played") setAudioWarning(false);
  }, []);

  useEffect(() => {
    if (config.language !== "ta") setAudioWarning(false);
  }, [config.language]);

  const preloadPose = useCallback(() => {
    if (!posePromiseRef.current) {
      posePromiseRef.current = loadPoseModule()
        .then(({ createPose }) => createPose())
        .then((detector) => {
          poseInstanceRef.current = detector;
          return detector;
        })
        .catch((error: unknown) => {
          posePromiseRef.current = null;
          throw error;
        });
    }
    return posePromiseRef.current;
  }, []);

  async function startCamera(facingMode = cameraFacingMode): Promise<boolean> {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraStatus("missing");
      setCameraError("cameraMissing");
      return false;
    }

    const requestId = ++cameraRequestIdRef.current;
    setCameraStatus("requesting");
    setVisionError(false);
    // Stop any previous camera handle first so single-consumer camera drivers can reopen cleanly.
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } },
        });
      } catch (firstError) {
        if (cameraRequestIdRef.current !== requestId) return false;
        const firstName = firstError instanceof DOMException ? firstError.name : "";
        if (firstName === "NotAllowedError" || firstName === "SecurityError" || firstName === "NotFoundError" || firstName === "DevicesNotFoundError") {
          throw firstError;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 150));
        if (cameraRequestIdRef.current !== requestId) return false;
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      }
      if (cameraRequestIdRef.current !== requestId) {
        stream.getTracks().forEach((track) => track.stop());
        return false;
      }
      streamRef.current = stream;
      const actualFacingMode = stream.getVideoTracks()[0]?.getSettings().facingMode;
      if (actualFacingMode === "user" || actualFacingMode === "environment") setCameraFacingMode(actualFacingMode);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        if (cameraRequestIdRef.current !== requestId) {
          stream.getTracks().forEach((track) => track.stop());
          if (streamRef.current === stream) streamRef.current = null;
          return false;
        }
      }
      setCameraStatus("ready");
      return true;
    } catch (error) {
      if (cameraRequestIdRef.current !== requestId) return false;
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
    sessionCalibrationRef.current = null;
    calibratorRef.current = new Calibrator();
    calibratingRef.current = true;
    lastUiUpdateAtRef.current = 0;
    setArmAngle(0);
    setArmVisible(false);
    setCalibrationProgress(0);
    setCalibrationReady(false);
    setCalibrationHint(null);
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
    measuringReachRef.current = true;
    setMeasuredReach(0);
    setReachProgress(0);
    setReachReady(false);
    setVisionError(false);
    setMeasuringReach(true);
    return true;
  }

  function stopCamera() {
    cameraRequestIdRef.current += 1;
    calibratingRef.current = false;
    measuringReachRef.current = false;
    runningRef.current = false;
    setCalibrating(false);
    setMeasuringReach(false);
    setRunning(false);
    setCalibrationHint(null);
    restUntilRef.current = 0;
    setRestSecondsLeft(0);
    setArmVisible(false);
    setArmAngle(0);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraStatus("idle");
  }

  function applyModelLabel(rep: RepEvent, label: string, runGeneration: number) {
    if (sessionGenerationRef.current !== runGeneration) return;
    const activeConfig = configRef.current;
    const preset = PRESETS[activeConfig.mode][activeConfig.exercise];
    const displayLabel = resolveDisplayModelLabel(rep, label, preset);
    if (label === "unknown") {
      setModelStatus("unavailable");
      if (!rep.valid) setLatestModelLabel(displayLabel);
      return;
    }
    const labeledRep = { ...rep, mlLabel: label };
    repsRef.current = repsRef.current.map((item) => item.index === rep.index ? labeledRep : item);
    setReps(repsRef.current);
    setLatestModelLabel(displayLabel);

    const currentSummary = summaryRef.current;
    if (!currentSummary || currentSummary.id !== sessionIdRef.current) return;
    const updatedSummary = { ...currentSummary, reps: currentSummary.reps.map((item) => item.index === rep.index ? labeledRep : item) };
    summaryRef.current = updatedSummary;
    setSummary(updatedSummary);
    if (updatedSummary.reps.length === 0) return;
    const historyKey = historyKeyRef.current;
    const updatedHistory = readHistory(historyKey).map((item) => item.id === updatedSummary.id ? updatedSummary : item);
    try { if (historyKey) localStorage.setItem(historyKey, JSON.stringify(updatedHistory)); } catch { /* keep in-memory history */ }
    setHistory((items) => items.map((item) => item.id === updatedSummary.id ? updatedSummary : item));
    void saveSession(updatedSummary).then(() => setHistorySyncError(false)).catch(() => setHistorySyncError(true));
  }

  const createTracker = useCallback((runGeneration: number, sessionTarget: number) => {
    const activeConfig = configRef.current;
    const preset = PRESETS[activeConfig.mode][activeConfig.exercise];
    return new RepTracker({ ...preset, targetAngle: sessionTarget, resetAngle: resetAngleRef.current }, (rep) => {
      if (attemptMismatchRef.current || wrongHandUntilRef.current > Date.now()) {
        if (attemptMismatchRef.current) setExerciseMismatch(true);
        return;
      }
      const numberedRep: RepEvent = { ...rep, index: ++completedRepNumberRef.current };
      repsRef.current = [...repsRef.current, numberedRep];
      setReps(repsRef.current);
      void apiClient
        .predictRep(numberedRep)
        .then((prediction) => {
          if (sessionGenerationRef.current !== runGeneration) return;
          applyModelLabel(numberedRep, prediction.label, runGeneration);
        })
        .catch(() =>
          loadClassifier()
            .then(({ predictRep }) => {
              if (sessionGenerationRef.current !== runGeneration) return;
              applyModelLabel(numberedRep, predictRep(numberedRep).label, runGeneration);
            })
            .catch(() => {
              setModelStatus("unavailable");
              if (!numberedRep.valid) {
                setLatestModelLabel(resolveDisplayModelLabel(numberedRep, "unknown", preset));
              }
            }),
        );

      if (!numberedRep.valid) {
        setBlockedReps((count) => count + 1);
        const blockedCue: MessageKey = numberedRep.reasons.length > 0 ? "rep_blocked" : "lift_higher";
        const blockedLight: Light = blockedCue === "rep_blocked" ? "red" : "yellow";
        lastRepCueUntilRef.current = Date.now() + REP_TOAST_MS;
        lastRepCueKeyRef.current = blockedCue;
        lastRepCueLightRef.current = blockedLight;
        lastUiMessageRef.current = blockedCue;
        lastUiLightRef.current = blockedLight;
        setMessage(blockedCue);
        setLight(blockedLight);
        void playFeedbackCue(blockedCue);
        return;
      }

      setTrueReps((count) => count + 1);
      lastRepCueUntilRef.current = Date.now() + REP_TOAST_MS;
      lastRepCueKeyRef.current = "rep_counted";
      lastRepCueLightRef.current = "green";
      lastUiMessageRef.current = "rep_counted";
      lastUiLightRef.current = "green";
      setMessage("rep_counted");
      setLight("green");
      const plan = patientPlanRef.current;
      const targetReps = plan?.status === "ready" ? plan.reps : 10;
      const targetSets = plan?.status === "ready" ? plan.sets : 1;
      const restSeconds = plan?.status === "ready" ? plan.restSeconds : 45;
      const nextRepCount = repsInSetRef.current + 1;
      if (nextRepCount >= targetReps) {
        repsInSetRef.current = 0;
        setRepsInSet(0);
        const nextSetCount = completedSetsRef.current + 1;
        completedSetsRef.current = nextSetCount;
        setCompletedSets(nextSetCount);
        if (nextSetCount >= targetSets) {
          // Mark target reached without auto-exiting; keep counting until user clicks End session.
          setDoseComplete(true);
        } else {
          restUntilRef.current = Date.now() + restSeconds * 1000;
          setRestSecondsLeft(restSeconds);
          setPhase("rest");
          setLight("green");
        }
      } else {
        repsInSetRef.current = nextRepCount;
        setRepsInSet(nextRepCount);
      }
      void playFeedbackCue("rep_counted");
    });
  }, [playFeedbackCue]);

  function startSession() {
    const plan = patientPlanRef.current;
    if (!calibrationRef.current || !calibrationReady || !reachReady || measuringReach || !streamRef.current || cameraStatus !== "ready" || plan?.status !== "ready" || !plan.exercises.includes(config.exercise)) return false;
    startedAtRef.current = Date.now();
    sessionGenerationRef.current += 1;
    const runGeneration = sessionGenerationRef.current;
    sessionIdRef.current = null;
    summaryRef.current = null;
    setLatestModelLabel(null);
    lastUiUpdateAtRef.current = 0;
    lastLeanSampleAtRef.current = 0;
    lastRepCueUntilRef.current = 0;
    completedRepNumberRef.current = 0;
    repsRef.current = [];
    // Keep CalibrationMeta attached while clearing prior preview smoothing samples for this session.
    sessionCalibrationRef.current = calibrationRef.current;
    resetFeatureSmoothing(calibrationRef.current);
    setTrueReps(0);
    setBlockedReps(0);
    setArmAngle(0);
    setReps([]);
    setLeanHistory([]);
    setSummary(null);
    setPhase("ready");
    setLight("green");
    setMessage("good_form");
    lastUiLightRef.current = "green";
    lastUiMessageRef.current = "good_form";
    lastUiPhaseRef.current = "ready";
    lastRepCueKeyRef.current = "good_form";
    lastRepCueLightRef.current = "green";
    const restingArm = getCalibrationMeta(calibrationRef.current)?.restingArmAngle0 ?? 15;
    const preset = PRESETS[config.mode][config.exercise];
    const personalCap = config.maxTargetAngle ?? preset.targetAngle;
    const safeObservedCap = Math.max(1, Math.min(measuredReach, personalCap));
    const minActionableTarget = Math.min(safeObservedCap, Math.round(restingArm + 18));
    const sessionTarget = Math.max(minActionableTarget, Math.min(plan.targetAngle, safeObservedCap));
    const resetFloor = Math.max(16, Math.round(restingArm + 6));
    resetAngleRef.current = Math.min(Math.max(10, sessionTarget - 10), Math.max(preset.resetAngle, resetFloor));
    targetAngleRef.current = sessionTarget;
    setTargetAngle(sessionTarget);
    attemptMismatchRef.current = false;
    mismatchFramesRef.current = 0;
    mismatchUntilRef.current = 0;
    wrongHandFramesRef.current = 0;
    wrongHandUntilRef.current = 0;
    wrongHandKindRef.current = null;
    setExerciseMismatch(false);
    setWrongHand(null);
    completedSetsRef.current = 0;
    repsInSetRef.current = 0;
    restUntilRef.current = 0;
    setCompletedSets(0);
    setRepsInSet(0);
    setRestSecondsLeft(0);
    setDoseComplete(false);
    trackerRef.current = createTracker(runGeneration, sessionTarget);
    runningRef.current = true;
    setRunning(true);
    return true;
  }

  function finishSession() {
    runningRef.current = false;
    setRunning(false);
    restUntilRef.current = 0;
    setRestSecondsLeft(0);
    setLight("green");
    setPhase("complete");
    const completedReps = repsRef.current;
    const derived = summarizeReps(completedReps);
    const activeConfig = configRef.current;
    const nextSummary: SessionSummary = {
      id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}`,
      startedAt: startedAtRef.current || Date.now(),
      mode: activeConfig.mode,
      exercise: activeConfig.exercise,
      lang: activeConfig.language,
      reps: completedReps,
      ...derived,
    };
    setSummary(nextSummary);
    summaryRef.current = nextSummary;
    sessionIdRef.current = nextSummary.id;
    setHistorySyncError(false);

    if (completedReps.length === 0) return;

    const finishedGen = sessionGenerationRef.current;
    const historyKey = historyKeyRef.current;
    const updatedHistory = [nextSummary, ...readHistory(historyKey)].slice(0, 30);
    try {
      if (historyKey) localStorage.setItem(historyKey, JSON.stringify(updatedHistory));
    } catch {
      // Keep the in-memory summary available if local storage is unavailable.
    }
    setHistory(updatedHistory);
    void saveSession(nextSummary).then(() => listSessions()).then((saved) => {
      if (sessionGenerationRef.current !== finishedGen || historyKeyRef.current !== historyKey) return;
      setHistory(saved);
    }).catch((error: unknown) => {
      console.error("Failed to sync completed session", error);
      if (sessionGenerationRef.current === finishedGen) setHistorySyncError(true);
    });
  }

  function resetSession() {
    sessionGenerationRef.current += 1;
    summaryRef.current = null;
    sessionIdRef.current = null;
    completedRepNumberRef.current = 0;
    runningRef.current = false;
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
    setMessage("good_form");
    lastUiLightRef.current = "green";
    lastUiMessageRef.current = "good_form";
    lastUiPhaseRef.current = "ready";
    lastRepCueUntilRef.current = 0;
    lastRepCueKeyRef.current = "good_form";
    lastRepCueLightRef.current = "green";
    setArmAngle(0);
    setExerciseMismatch(false);
    setWrongHand(null);
    attemptMismatchRef.current = false;
    mismatchFramesRef.current = 0;
    mismatchUntilRef.current = 0;
    wrongHandFramesRef.current = 0;
    wrongHandUntilRef.current = 0;
    wrongHandKindRef.current = null;
    repsRef.current = [];
    trackerRef.current = null;
    sessionCalibrationRef.current = null;
  }

  function markSessionSynced() {
    setHistorySyncError(false);
  }

  function skipRest() {
    if (!runningRef.current || restUntilRef.current <= 0) return;
    restUntilRef.current = 0;
    setRestSecondsLeft(0);
    setPhase("ready");
    setLight("green");
    lastUiLightRef.current = "green";
    lastUiPhaseRef.current = "ready";
    trackerRef.current = createTracker(sessionGenerationRef.current, targetAngleRef.current);
    attemptMismatchRef.current = false;
    mismatchFramesRef.current = 0;
    mismatchUntilRef.current = 0;
    wrongHandFramesRef.current = 0;
    wrongHandUntilRef.current = 0;
    wrongHandKindRef.current = null;
    setExerciseMismatch(false);
    setWrongHand(null);
  }

  // Independent rest-period countdown so stepping away from the camera never freezes rest.
  useEffect(() => {
    if (!running || restSecondsLeft <= 0) return;
    const timer = window.setInterval(() => {
      if (restUntilRef.current <= 0) return;
      const remaining = Math.max(0, Math.ceil((restUntilRef.current - Date.now()) / 1000));
      if (remaining > 0) {
        setRestSecondsLeft((current) => current === remaining ? current : remaining);
        return;
      }
      restUntilRef.current = 0;
      setRestSecondsLeft(0);
      setPhase("ready");
      setLight("green");
      trackerRef.current = createTracker(sessionGenerationRef.current, targetAngleRef.current);
      attemptMismatchRef.current = false;
      mismatchUntilRef.current = 0;
      wrongHandUntilRef.current = 0;
      setExerciseMismatch(false);
      setWrongHand(null);
    }, 250);
    return () => window.clearInterval(timer);
  }, [createTracker, restSecondsLeft > 0, running]);

  useEffect(() => {
    let cancelled = false;
    let generation = 0;
    let loadedUserId: string | undefined = undefined;
    const loadAccountHistory = async (force = false) => {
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
          loadedUserId = undefined;
          setHistory([]);
          return;
        }
        if (!force && loadedUserId === userId) return;
        loadedUserId = userId;
        const local = readHistory(key);
        if (local.length > 0) setHistory(local);
        const saved = await listSessions();
        if (cancelled || run !== generation) return;
        const byId = new Map([...saved, ...local].map((item) => [item.id, item]));
        const merged = [...byId.values()].sort((a, b) => b.startedAt - a.startedAt).slice(0, 100);
        setHistory(merged);
        try { localStorage.setItem(key!, JSON.stringify(merged.slice(0, 30))); } catch { /* session remains available in state */ }
      } catch (error) {
        console.error("Unable to sync session history", error);
        if (!cancelled && run === generation) {
          setHistory(readHistory(historyKeyRef.current));
          setHistorySyncError(true);
        }
      }
    };
    void loadAccountHistory(true);
    const subscription = supabase?.auth.onAuthStateChange((event, authSession) => {
      const nextId = authSession?.user.id;
      if (event === "SIGNED_OUT" || (event === "SIGNED_IN" && nextId !== loadedUserId)) {
        // Defer Supabase calls until after its auth callback returns.
        window.setTimeout(() => { void loadAccountHistory(true); }, 0);
      }
    }).data.subscription;
    return () => {
      cancelled = true;
      subscription?.unsubscribe();
    };
  }, [config.userId]);

  useEffect(() => {
    if (cameraStatus !== "ready") return;
    let cancelled = false;
    let frameId = 0;

    async function beginFrameLoop() {
      try {
        const pose = await preloadPose();
        if (cancelled) return;
        lastVideoTimeRef.current = -1;
        overlayCacheRef.current.clear();

        const processFrame = (timestamp: number) => {
          if (cancelled) return;
          try {
            const video = videoRef.current;
            if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
              const isNewVideoFrame = video.currentTime !== lastVideoTimeRef.current;
              const frame = isNewVideoFrame ? pose.detect(video, timestamp) : null;
              if (isNewVideoFrame) lastVideoTimeRef.current = video.currentTime;
              drawPoseOverlay(poseOverlayCanvasRef.current, video, frame, showPoseOverlayRef.current, overlayCacheRef.current, timestamp);
              if (!isNewVideoFrame) {
                frameId = window.requestAnimationFrame(processFrame);
                return;
              }
              const activeSide = configRef.current.side;
              const activeExercise = configRef.current.exercise;
              const selectedArmVisible = frame ? isSelectedArmVisible(frame, activeSide) : false;

              if (frame && calibratingRef.current && !calibrationRef.current && calibratorRef.current) {
                const result = calibratorRef.current.push(frame, activeSide);
                const progress = Math.round(result.progress * 100);
                setCalibrationProgress((current) => current === progress ? current : progress);
                setCalibrationHint(result.done ? null : (result.hint ?? null));
                if (result.done && result.cal) {
                  calibrationRef.current = result.cal;
                  calibratingRef.current = false;
                  setCalibrationHint(null);
                  setCalibrationReady(true);
                  setCalibrating(false);
                }
              }

              if (!runningRef.current && timestamp - lastUiUpdateAtRef.current >= 120) {
                lastUiUpdateAtRef.current = timestamp;
                const nextFraming = evaluateFraming(frame);
                setFramingStatus((current) => current === nextFraming ? current : nextFraming);
                if (frame && calibrationRef.current && selectedArmVisible) {
                  const calibrated = computeFeatures(frame, calibrationRef.current);
                  if (calibrated.visible && Number.isFinite(calibrated.armAngle)) {
                    setArmVisible(true);
                    setArmAngle(Math.round(calibrated.armAngle));
                  } else {
                    setArmVisible(false);
                    setArmAngle(0);
                  }
                } else {
                  setArmVisible(false);
                  setArmAngle(0);
                }
              }

              if (measuringReachRef.current && calibrationRef.current && frame && selectedArmVisible) {
                const features = computeFeatures(frame, calibrationRef.current);
                if (features.visible && Number.isFinite(features.armAngle)) {
                  reachAngleSamplesRef.current.push({ angle: features.armAngle, at: timestamp });
                }
              }

              const sessionCal = sessionCalibrationRef.current ?? calibrationRef.current;
              if (frame && runningRef.current && sessionCal && trackerRef.current && restUntilRef.current === 0) {
                const rawFeatures = computeFeatures(frame, sessionCal);
                const features = rawFeatures.visible && selectedArmVisible ? rawFeatures : { ...rawFeatures, visible: false };
                const selectionIssue = detectArmSelectionIssue({
                  frame,
                  activeSide,
                  selectedVisible: features.visible,
                  selectedArmAngle: features.armAngle,
                  resetAngle: resetAngleRef.current,
                  targetAngle: targetAngleRef.current,
                });

                if (selectionIssue) {
                  wrongHandFramesRef.current += 1;
                  if (wrongHandFramesRef.current >= 3) {
                    wrongHandUntilRef.current = Date.now() + 1_200;
                    wrongHandKindRef.current = selectionIssue;
                    setWrongHand(selectionIssue);
                    const cueKey = selectionIssue === "left_for_right"
                      ? "wrong_hand_left"
                      : selectionIssue === "right_for_left"
                        ? "wrong_hand_right"
                        : selectionIssue === "both_for_left"
                          ? "both_hands_left"
                          : "both_hands_right";
                    void playFeedbackCue(cueKey);
                  }
                } else {
                  wrongHandFramesRef.current = 0;
                  const singleWrongClearedBySelectedLift = wrongHandKindRef.current !== "both_for_left"
                    && wrongHandKindRef.current !== "both_for_right"
                    && features.visible
                    && features.armAngle > Math.max(resetAngleRef.current + 6, 26);
                  const returnedToRest = features.visible && features.armAngle <= resetAngleRef.current + 5;
                  if (Date.now() >= wrongHandUntilRef.current || singleWrongClearedBySelectedLift || returnedToRest) {
                    wrongHandUntilRef.current = 0;
                    wrongHandKindRef.current = null;
                    setWrongHand((current) => current ? null : current);
                  }
                }

                const directionCheckMin = Math.max(45, Math.round(targetAngleRef.current * 0.85));
                if (features.visible && features.armAngle >= directionCheckMin && detectRaiseDirectionMismatch(frame, activeSide, activeExercise)) {
                  mismatchFramesRef.current += 1;
                  if (mismatchFramesRef.current >= 5) {
                    attemptMismatchRef.current = true;
                    mismatchUntilRef.current = Date.now() + 1_200;
                    setExerciseMismatch(true);
                    void playFeedbackCue(activeExercise === "front_raise" ? "wrong_side_movement" : "wrong_front_movement");
                  }
                } else {
                  mismatchFramesRef.current = 0;
                }

                const update = trackerRef.current.update(features);
                if (update.message === "lift_higher") {
                  lastRepCueUntilRef.current = Date.now() + REP_TOAST_MS;
                  lastRepCueKeyRef.current = "lift_higher";
                  lastRepCueLightRef.current = "yellow";
                }
                if (update.audioCue && update.audioCue !== "rep_counted" && update.audioCue !== "rep_blocked") {
                  void playFeedbackCue(update.audioCue);
                }

                const nowMs = Date.now();
                const repJustFinished = update.message === "rep_counted" || update.message === "rep_blocked" || update.message === "lift_higher";
                let targetMessage: MessageKey = "good_form";
                let targetLight: Light = update.light;

                if (!features.visible) {
                  targetMessage = "move_into_view";
                } else if (repJustFinished) {
                  targetMessage = lastRepCueKeyRef.current;
                  targetLight = update.light === "red" ? "red" : lastRepCueLightRef.current;
                } else if (update.light !== "green") {
                  lastRepCueUntilRef.current = 0;
                  targetMessage = update.message ?? "good_form";
                } else if (nowMs < lastRepCueUntilRef.current) {
                  targetMessage = lastRepCueKeyRef.current;
                  targetLight = lastRepCueLightRef.current;
                } else {
                  targetMessage = update.message ?? "good_form";
                }

                const alertBorder = attemptMismatchRef.current || wrongHandUntilRef.current > nowMs;
                const resolvedLight: Light = alertBorder ? "red" : targetLight;
                const nextPhase = update.phase.toLowerCase();

                if (resolvedLight !== lastUiLightRef.current) {
                  lastUiLightRef.current = resolvedLight;
                  setLight(resolvedLight);
                }
                if (targetMessage !== lastUiMessageRef.current) {
                  lastUiMessageRef.current = targetMessage;
                  setMessage(targetMessage);
                }
                if (nextPhase !== lastUiPhaseRef.current) {
                  lastUiPhaseRef.current = nextPhase;
                  setPhase(nextPhase);
                }

                if (timestamp - lastUiUpdateAtRef.current >= 120) {
                  lastUiUpdateAtRef.current = timestamp;
                  setArmVisible(features.visible && Number.isFinite(features.armAngle));
                  setArmAngle(features.visible && Number.isFinite(features.armAngle) ? Math.round(features.armAngle) : 0);
                }
                if (features.visible && timestamp - lastLeanSampleAtRef.current >= 500) {
                  lastLeanSampleAtRef.current = timestamp;
                  setLeanHistory((points) => [...points.slice(-299), Math.abs(features.trunkLean)]);
                }

                if (update.phase === "IDLE") {
                  attemptMismatchRef.current = false;
                  mismatchFramesRef.current = 0;
                  const returnedToRest = features.visible && features.armAngle <= resetAngleRef.current + 5;
                  if (returnedToRest || Date.now() >= mismatchUntilRef.current) {
                    mismatchUntilRef.current = 0;
                    setExerciseMismatch((current) => current ? false : current);
                  }
                }
              }
            }
            if (measuringReachRef.current && calibrationRef.current) {
              const elapsed = Math.max(0, timestamp - reachStartedAtRef.current);
              const progress = Math.min(100, Math.round((elapsed / 10_000) * 100));
              setReachProgress((current) => current === progress ? current : progress);
              if (timestamp - lastReachUiUpdateAtRef.current >= 120 && reachAngleSamplesRef.current.length >= REACH_REST_SAMPLES + REACH_STABLE_WINDOW) {
                lastReachUiUpdateAtRef.current = timestamp;
                setMeasuredReach(stableReachEstimate(reachAngleSamplesRef.current));
              }
              if (elapsed >= 10_000) {
                const angle = stableReachEstimate(reachAngleSamplesRef.current);
                measuringReachRef.current = false;
                setReachProgress(100);
                setMeasuredReach(angle);
                setReachReady(angle > 0);
                setMeasuringReach(false);
                if (angle <= 0) setVisionError(true);
              }
            }
            frameId = window.requestAnimationFrame(processFrame);
          } catch (error) {
            console.error("Pose frame processing error", error);
            calibratingRef.current = false;
            measuringReachRef.current = false;
            runningRef.current = false;
            setVisionError(true);
            setCameraError("visionError");
            setCalibrating(false);
            setMeasuringReach(false);
            setRunning(false);
          }
        };

        frameId = window.requestAnimationFrame(processFrame);
      } catch {
        if (cancelled) return;
        posePromiseRef.current = null;
        calibratingRef.current = false;
        measuringReachRef.current = false;
        runningRef.current = false;
        setVisionError(true);
        setCameraError("visionError");
        setCalibrating(false);
        setMeasuringReach(false);
        setRunning(false);
      }
    }

    void beginFrameLoop();
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frameId);
    };
  }, [cameraStatus, playFeedbackCue, preloadPose]);

  useEffect(() => {
    const releaseMedia = () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
    window.addEventListener("pagehide", releaseMedia);
    return () => {
      window.removeEventListener("pagehide", releaseMedia);
      releaseMedia();
      poseInstanceRef.current?.close();
      poseInstanceRef.current = null;
      posePromiseRef.current = null;
    };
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
    framingStatus,
    visionError,
    calibrating,
    calibrationProgress,
    calibrationReady,
    calibrationHint,
    measuringReach,
    reachProgress,
    measuredReach,
    reachReady,
    exerciseMismatch,
    wrongHand,
    patientPlan,
    audioWarning,
    completedSets,
    repsInSet,
    restSecondsLeft,
    doseComplete,
    targetAngle,
    historySyncError,
    markSessionSynced,
    modelStatus,
    latestModelLabel,
    preloadPose,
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
    armVisible,
    reps,
    leanHistory,
    summary,
    history,
    startSession,
    finishSession,
    resetSession,
    skipRest,
  };
}
