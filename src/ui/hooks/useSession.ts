"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Calibration, Exercise, Light, MessageKey, Mode, PoseFrame, RepEvent, SessionSummary, Side } from "../../types";
import { Calibrator } from "../../core/calibration";
import { computeFeatures } from "../../core/features";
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

export type CameraStatus = "idle" | "requesting" | "ready" | "denied" | "missing" | "error";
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
  for (const index of [7, 8, 11, 12, 13, 14, 15, 16, 23, 24]) {
    const point = visible(index);
    if (!point) continue;
    context.beginPath();
    context.arc(point.x * width, point.y * height, Math.max(3.5, width / 170), 0, Math.PI * 2);
    context.fill();
  }
  context.restore();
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

interface ReachSample { angle: number; at: number }
const REACH_REST_SAMPLES = 8;
const REACH_STABLE_WINDOW = 7;
const REACH_MIN_LIFT_DEGREES = 6;
const REP_TOAST_MS = 2_000;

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

function landmarkInView(landmark: { x: number; y: number; visibility: number } | undefined, minVisibility: number): boolean {
  return Boolean(
    landmark
    && Number.isFinite(landmark.x)
    && Number.isFinite(landmark.y)
    && landmark.visibility >= minVisibility
    && landmark.x >= 0
    && landmark.x <= 1
    && landmark.y >= 0
    && landmark.y <= 1,
  );
}

function isSelectedArmVisible(frame: PoseFrame, side: Side): boolean {
  const shoulderIndex = side === "left" ? 11 : 12;
  const elbowIndex = side === "left" ? 13 : 14;
  const wristIndex = side === "left" ? 15 : 16;
  const shoulderWorld = frame.world[shoulderIndex];
  const elbowWorld = frame.world[elbowIndex];
  const wristWorld = frame.world[wristIndex];
  return (
    landmarkInView(frame.image[11], 0.5)
    && landmarkInView(frame.image[12], 0.5)
    && landmarkInView(frame.image[shoulderIndex], 0.5)
    && landmarkInView(frame.image[elbowIndex], 0.5)
    && Boolean(frame.image[wristIndex] && frame.image[wristIndex].visibility >= 0.5)
    && Boolean(shoulderWorld && shoulderWorld.visibility >= 0.5 && elbowWorld && elbowWorld.visibility >= 0.5 && wristWorld && wristWorld.visibility >= 0.5)
  );
}

type Vec3 = { x: number; y: number; z: number };
const sub3 = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot3 = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const len3 = (v: Vec3): number => Math.hypot(v.x, v.y, v.z);
const norm3 = (v: Vec3): Vec3 => {
  const l = len3(v);
  return l > 1e-6 ? { x: v.x / l, y: v.y / l, z: v.z / l } : { x: 0, y: 0, z: 0 };
};
const cross3 = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});

function measureWorldArmAngle(frame: PoseFrame, side: Side): number | null {
  const shoulderIndex = side === "left" ? 11 : 12;
  const elbowIndex = side === "left" ? 13 : 14;
  const shoulder = frame.world[shoulderIndex];
  const elbow = frame.world[elbowIndex];
  const lShoulder = frame.world[11];
  const rShoulder = frame.world[12];
  const lHip = frame.world[23];
  const rHip = frame.world[24];
  if (!shoulder || !elbow || shoulder.visibility < 0.5 || elbow.visibility < 0.5) return null;
  let torso: Vec3 = { x: 0, y: 1, z: 0 };
  if (lShoulder && rShoulder && lHip && rHip
    && lShoulder.visibility >= 0.5 && rShoulder.visibility >= 0.5
    && lHip.visibility >= 0.5 && rHip.visibility >= 0.5) {
    const sMid = { x: (lShoulder.x + rShoulder.x) / 2, y: (lShoulder.y + rShoulder.y) / 2, z: (lShoulder.z + rShoulder.z) / 2 };
    const hMid = { x: (lHip.x + rHip.x) / 2, y: (lHip.y + rHip.y) / 2, z: (lHip.z + rHip.z) / 2 };
    const candidate = sub3(hMid, sMid);
    if (len3(candidate) > 1e-5) torso = candidate;
  }
  const arm = sub3(elbow, shoulder);
  const denom = len3(torso) * len3(arm);
  if (denom <= 1e-6) return null;
  const cos = Math.max(-1, Math.min(1, dot3(torso, arm) / denom));
  return Math.acos(cos) * 180 / Math.PI;
}

/** Detect whether the raised upper arm is oriented sideways (abduction) or forward (flexion) in 3D chest coordinates. */
function detectRaiseDirectionMismatch(frame: PoseFrame, side: Side, expected: Exercise): boolean {
  const lShoulder = frame.world[11];
  const rShoulder = frame.world[12];
  const activeShoulder = frame.world[side === "left" ? 11 : 12];
  const activeElbow = frame.world[side === "left" ? 13 : 14];
  const lHip = frame.world[23];
  const rHip = frame.world[24];
  if (!lShoulder || !rShoulder || !activeShoulder || !activeElbow
    || lShoulder.visibility < 0.5 || rShoulder.visibility < 0.5
    || activeShoulder.visibility < 0.5 || activeElbow.visibility < 0.5) {
    return false;
  }
  let up: Vec3 = { x: 0, y: -1, z: 0 };
  if (lHip && rHip && lHip.visibility >= 0.5 && rHip.visibility >= 0.5) {
    const sMid = { x: (lShoulder.x + rShoulder.x) / 2, y: (lShoulder.y + rShoulder.y) / 2, z: (lShoulder.z + rShoulder.z) / 2 };
    const hMid = { x: (lHip.x + rHip.x) / 2, y: (lHip.y + rHip.y) / 2, z: (lHip.z + rHip.z) / 2 };
    const cand = sub3(sMid, hMid);
    if (len3(cand) > 1e-5) up = norm3(cand);
  }
  const shoulderSpan = side === "left" ? sub3(lShoulder, rShoulder) : sub3(rShoulder, lShoulder);
  const lateralRaw = {
    x: shoulderSpan.x - up.x * dot3(shoulderSpan, up),
    y: shoulderSpan.y - up.y * dot3(shoulderSpan, up),
    z: shoulderSpan.z - up.z * dot3(shoulderSpan, up),
  };
  if (len3(lateralRaw) < 1e-4) return false;
  const lateralAxis = norm3(lateralRaw);
  const forwardAxis = norm3(cross3(up, lateralAxis));
  const arm = sub3(activeElbow, activeShoulder);
  const horiz = {
    x: arm.x - up.x * dot3(arm, up),
    y: arm.y - up.y * dot3(arm, up),
    z: arm.z - up.z * dot3(arm, up),
  };
  const sideComp = dot3(horiz, lateralAxis);
  const frontComp = Math.abs(dot3(horiz, forwardAxis));
  if (expected === "front_raise") {
    return sideComp > Math.max(0.05, frontComp * 1.25);
  }
  return frontComp > Math.max(0.05, sideComp * 1.25);
}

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
  const mismatchUntilRef = useRef(0);
  const wrongHandUntilRef = useRef(0);
  const resetAngleRef = useRef(20);
  const startedAtRef = useRef(0);
  const lastUiUpdateAtRef = useRef(0);
  const lastLeanSampleAtRef = useRef(0);
  const lastRepCueUntilRef = useRef(0);
  const showPoseOverlayRef = useRef(true);

  const [cameraStatus, setCameraStatus] = useState<CameraStatus>("idle");
  const [cameraFacingMode, setCameraFacingMode] = useState<"user" | "environment">(() => typeof window !== "undefined" && window.matchMedia("(max-width: 768px)").matches ? "environment" : "user");
  const [poseOverlayEnabled, setPoseOverlayEnabled] = useState(true);
  const [cameraError, setCameraError] = useState<"cameraBlocked" | "cameraMissing" | "cameraError" | "visionError">("cameraError");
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
  const [wrongHand, setWrongHand] = useState<"left_for_right" | "right_for_left" | null>(null);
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
    measuredReach: measuredReach || config.baselineAngle || 0,
    mode: config.mode,
    exercise: config.exercise,
    history,
    checkins: config.checkins ?? [],
  }), [config.baselineAngle, config.checkins, config.exercise, config.mode, config.patientProfile, history, measuredReach]);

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
            .catch(() => setModelStatus("unavailable")),
        );

      if (!numberedRep.valid) {
        setBlockedReps((count) => count + 1);
        const blockedCue: MessageKey = numberedRep.reasons.length > 0 ? "rep_blocked" : "lift_higher";
        lastRepCueUntilRef.current = Date.now() + REP_TOAST_MS;
        setMessage(blockedCue);
        void playFeedbackCue(blockedCue);
        return;
      }

      setTrueReps((count) => count + 1);
      lastRepCueUntilRef.current = Date.now() + REP_TOAST_MS;
      setMessage("rep_counted");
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
    // Clone calibration so feature EMA smoothing starts clean for this session.
    sessionCalibrationRef.current = { ...calibrationRef.current };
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
    const sessionTarget = Math.min(plan.targetAngle, safeObservedCap);
    resetAngleRef.current = Math.min(preset.resetAngle, Math.max(4, Math.round(sessionTarget * 0.5)));
    targetAngleRef.current = sessionTarget;
    setTargetAngle(sessionTarget);
    attemptMismatchRef.current = false;
    mismatchUntilRef.current = 0;
    wrongHandUntilRef.current = 0;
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
    setArmAngle(0);
    setExerciseMismatch(false);
    setWrongHand(null);
    attemptMismatchRef.current = false;
    mismatchUntilRef.current = 0;
    wrongHandUntilRef.current = 0;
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
    trackerRef.current = createTracker(sessionGenerationRef.current, targetAngleRef.current);
    attemptMismatchRef.current = false;
    mismatchUntilRef.current = 0;
    wrongHandUntilRef.current = 0;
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

        const processFrame = (timestamp: number) => {
          if (cancelled) return;
          try {
            const video = videoRef.current;
            if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
              const frame = pose.detect(video, timestamp);
              drawPoseOverlay(poseOverlayCanvasRef.current, video, frame, showPoseOverlayRef.current);
              const activeSide = configRef.current.side;
              const activeExercise = configRef.current.exercise;
              const selectedArmVisible = frame ? isSelectedArmVisible(frame, activeSide) : false;

              if (frame && calibratingRef.current && !calibrationRef.current && calibratorRef.current) {
                const result = calibratorRef.current.push(frame, activeSide);
                const progress = Math.round(result.progress * 100);
                setCalibrationProgress((current) => current === progress ? current : progress);
                setCalibrationHint(null);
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
                const otherSide: Side = activeSide === "left" ? "right" : "left";
                const otherArmInView = isSelectedArmVisible(frame, otherSide);
                const otherArmAngle = otherArmInView ? measureWorldArmAngle(frame, otherSide) : null;
                const wrongHandThreshold = Math.max(26, Math.round(targetAngleRef.current * 0.65));
                const selectedResting = !features.visible || features.armAngle <= Math.max(resetAngleRef.current + 5, 24);
                const raisingWrongHand = otherArmAngle !== null && otherArmAngle >= wrongHandThreshold && selectedResting;

                if (raisingWrongHand) {
                  wrongHandUntilRef.current = Date.now() + 2_500;
                  setWrongHand(otherSide === "left" ? "left_for_right" : "right_for_left");
                  void playFeedbackCue(otherSide === "left" ? "wrong_hand_left" : "wrong_hand_right");
                } else if (Date.now() >= wrongHandUntilRef.current || (features.visible && features.armAngle > Math.max(resetAngleRef.current + 6, 26))) {
                  wrongHandUntilRef.current = 0;
                  setWrongHand((current) => current ? null : current);
                }

                const directionCheckMin = Math.min(28, Math.max(20, Math.round(targetAngleRef.current * 0.65)));
                if (features.visible && features.armAngle >= directionCheckMin) {
                  if (detectRaiseDirectionMismatch(frame, activeSide, activeExercise)) {
                    attemptMismatchRef.current = true;
                    mismatchUntilRef.current = Date.now() + 2_500;
                    setExerciseMismatch(true);
                    void playFeedbackCue(activeExercise === "front_raise" ? "wrong_side_movement" : "wrong_front_movement");
                  }
                }

                const update = trackerRef.current.update(features);
                if (update.message) {
                  setMessage(update.message);
                  if (update.message === "rep_counted" || update.message === "rep_blocked") {
                    lastRepCueUntilRef.current = Date.now() + REP_TOAST_MS;
                  } else {
                    if (update.message === "lift_higher") lastRepCueUntilRef.current = Date.now() + REP_TOAST_MS;
                    void playFeedbackCue(update.message);
                  }
                } else if (update.light === "green" && Date.now() >= lastRepCueUntilRef.current) {
                  setMessage((current) => current === "good_form" ? current : "good_form");
                }

                const alertBorder = attemptMismatchRef.current || wrongHandUntilRef.current > Date.now();
                if (timestamp - lastUiUpdateAtRef.current >= 120) {
                  lastUiUpdateAtRef.current = timestamp;
                  setArmVisible(features.visible && Number.isFinite(features.armAngle));
                  setArmAngle(features.visible && Number.isFinite(features.armAngle) ? Math.round(features.armAngle) : 0);
                  setPhase(update.phase.toLowerCase());
                  setLight(alertBorder ? "red" : update.light);
                }
                if (features.visible && timestamp - lastLeanSampleAtRef.current >= 500) {
                  lastLeanSampleAtRef.current = timestamp;
                  setLeanHistory((points) => [...points.slice(-299), Math.abs(features.trunkLean)]);
                }

                if (update.phase === "IDLE") {
                  attemptMismatchRef.current = false;
                  if (Date.now() >= mismatchUntilRef.current) {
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
