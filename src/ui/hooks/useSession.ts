import { useCallback, useEffect, useRef, useState } from "react";
import type { Exercise, Light, Mode, RepEvent, SessionSummary, Side } from "../../types";
import { summarizeReps } from "../../core/summary";
import { playCue } from "../audio";
import type { Language } from "../i18n";

export type CameraStatus = "idle" | "requesting" | "ready" | "denied" | "missing" | "error";
export type { Exercise, Light, Mode, Side } from "../../types";
type SessionRep = RepEvent;

const HISTORY_KEY = "neuroalign.session-history.v1";
const REPS_PER_CYCLE = 12;

function readHistory(): SessionSummary[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]");
    return Array.isArray(value) ? (value as SessionSummary[]) : [];
  } catch {
    return [];
  }
}

export function useSession(config: { mode: Mode; exercise: Exercise; side: Side; language: Language }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const tickRef = useRef(0);
  const startedAtRef = useRef(0);
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>("idle");
  const [cameraError, setCameraError] = useState<"cameraBlocked" | "cameraMissing" | "cameraError">("cameraError");
  const [running, setRunning] = useState(false);
  const [phase, setPhase] = useState("ready");
  const [light, setLight] = useState<Light>("green");
  const [message, setMessage] = useState<import("../../types").MessageKey>("good_form");
  const [trueReps, setTrueReps] = useState(0);
  const [blockedReps, setBlockedReps] = useState(0);
  const [armAngle, setArmAngle] = useState(0);
  const [reps, setReps] = useState<SessionRep[]>([]);
  const [leanHistory, setLeanHistory] = useState<number[]>([0, 1, 0, 2, 1, 0, 1, 0, 1, 0]);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [history, setHistory] = useState<SessionSummary[]>(() => readHistory());

  const attachVideo = useCallback((node: HTMLVideoElement | null) => {
    videoRef.current = node;
    if (node && streamRef.current) {
      node.srcObject = streamRef.current;
      void node.play().catch(() => undefined);
    }
  }, []);

  async function startCamera(): Promise<boolean> {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraStatus("missing");
      setCameraError("cameraMissing");
      return false;
    }

    setCameraStatus("requesting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = stream;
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

  function stopCamera() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraStatus("idle");
  }

  function startSession() {
    tickRef.current = 0;
    startedAtRef.current = Date.now();
    setTrueReps(0);
    setBlockedReps(0);
    setArmAngle(0);
    setReps([]);
    setLeanHistory([0, 1, 0, 2, 1, 0, 1, 0, 1, 0]);
    setSummary(null);
    setPhase("lifting");
    setLight("green");
    setMessage("good_form");
    setRunning(true);
  }

  function finishSession() {
    setRunning(false);
    setLight("green");
    setPhase("complete");
    const derived = summarizeReps(reps);
    const nextSummary: SessionSummary = {
      id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}`,
      startedAt: startedAtRef.current || Date.now(),
      mode: config.mode,
      exercise: config.exercise,
      lang: config.language,
      reps,
      ...derived,
    };
    setSummary(nextSummary);
    const updatedHistory = [nextSummary, ...readHistory()].slice(0, 30);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(updatedHistory));
    } catch {
      // Keep the in-memory summary available if local storage is unavailable.
    }
    setHistory(updatedHistory);
  }

  function resetSession() {
    setRunning(false);
    setSummary(null);
    setPhase("ready");
    setLight("green");
    setArmAngle(0);
  }

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      tickRef.current += 1;
      const tick = tickRef.current;
      const cycleStep = tick % REPS_PER_CYCLE;
      const rising = cycleStep <= 6;
      const angle = rising ? cycleStep * 15 : (REPS_PER_CYCLE - cycleStep) * 15;
      const repNumber = Math.ceil(tick / REPS_PER_CYCLE);
      const compensatedRep = repNumber % 3 === 2;
      const inCompensation = compensatedRep && cycleStep >= 4 && cycleStep <= 8;

      setArmAngle(Math.min(angle, 90));
      setPhase(cycleStep < 4 ? "lifting" : cycleStep < 8 ? "holding" : "lowering");
      setLight(inCompensation && cycleStep >= 6 ? "red" : inCompensation ? "yellow" : "green");
      if (inCompensation) setMessage(cycleStep >= 6 ? "lean_right" : "keep_shoulders_down");
      else setMessage(cycleStep > 2 && cycleStep < 6 ? "good_form" : "lift_higher");

      if (tick % 4 === 0) {
        const point = inCompensation ? 8 : Math.max(0, Math.round(Math.sin(tick / 3) * 2));
        setLeanHistory((points) => [...points.slice(-15), point]);
      }

      if (cycleStep === 0) {
        const valid = !compensatedRep;
        const peakArm = 82 + ((repNumber * 7) % 9);
        const nextRep: SessionRep = {
          index: repNumber,
          t: Date.now(),
          valid,
          reasons: valid ? [] : ["lean"],
          peakArm,
          peakLean: valid ? 3 + (repNumber % 3) : 12,
          peakShrug: valid ? 3 : 9,
          minTorso: 0.94,
          durationMs: 4_800,
          riseSpeed: 18,
        };
        setReps((current) => [...current, nextRep]);
        if (valid) {
          setTrueReps((count) => count + 1);
          void playCue(config.language, "rep_counted");
        } else {
          setBlockedReps((count) => count + 1);
          void playCue(config.language, "rep_blocked");
        }
      }
    }, 400);
    return () => window.clearInterval(timer);
  }, [config.language, running]);

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  return {
    attachVideo,
    cameraStatus,
    cameraError,
    startCamera,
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
