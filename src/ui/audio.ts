import type { MessageKey as CoreMessageKey } from "../types";
import type { Language, MessageKey as UiMessageKey } from "./i18n";
import { t } from "./i18n";

export type CueKey =
  | CoreMessageKey
  | "wrong_side_movement"
  | "wrong_front_movement"
  | "wrong_hand_left"
  | "wrong_hand_right"
  | "both_hands_left"
  | "both_hands_right";

const cueText: Record<CueKey, UiMessageKey> = {
  good_form: "goodForm",
  keep_shoulders_down: "keepShouldersDown",
  lean_left: "leanLeft",
  lean_right: "leanRight",
  straighten_back: "straightenBack",
  lift_higher: "liftHigher",
  rep_counted: "goodForm",
  rep_blocked: "repBlocked",
  move_into_view: "moveIntoView",
  wrong_side_movement: "wrongSideMovement",
  wrong_front_movement: "wrongFrontMovement",
  wrong_hand_left: "wrongHandLeft",
  wrong_hand_right: "wrongHandRight",
  both_hands_left: "bothHandsLeft",
  both_hands_right: "bothHandsRight",
};

const lastCueAt = new Map<CueKey, number>();
let lastSpokenAt = 0;
let audioUnlocked = false;
let sharedAudioContext: AudioContext | null = null;

export function isAudioUnlocked(): boolean {
  return audioUnlocked;
}

function ensureAudioContext(): AudioContext | null {
  if (typeof window === "undefined" || !window.AudioContext) return null;
  if (!sharedAudioContext || sharedAudioContext.state === "closed") {
    sharedAudioContext = new window.AudioContext();
  }
  return sharedAudioContext;
}

/** Play an instant non-blocking acoustic chime fallback when a device lacks spoken Tamil TTS. */
function playFallbackTone(key: CueKey): void {
  try {
    const context = ensureAudioContext();
    if (!context || context.state !== "running") return;
    const now = context.currentTime;
    const isPositive = key === "rep_counted" || key === "good_form";
    const isAlert = key === "rep_blocked" || key.startsWith("wrong_");
    const notes = isPositive ? [523.25, 659.25] : isAlert ? [330, 247] : [440];
    notes.forEach((freq, index) => {
      const osc = context.createOscillator();
      const gain = context.createGain();
      const start = now + index * 0.11;
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.08, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);
      osc.connect(gain);
      gain.connect(context.destination);
      osc.start(start);
      osc.stop(start + 0.15);
    });
  } catch {
    // Ignore Web Audio errors on restricted devices.
  }
}

/** Call from a user gesture so mobile and desktop browsers unlock audio and warm up speech voices. */
export async function unlockAudio(): Promise<void> {
  try {
    const context = ensureAudioContext();
    if (context) {
      await context.resume();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      gain.gain.value = 0;
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.01);
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.getVoices();
    }
    audioUnlocked = true;
  } catch {
    audioUnlocked = false;
  }
}

function hasPrefixVoice(voices: SpeechSynthesisVoice[], prefix: "en" | "ta"): boolean {
  return voices.some((voice) => voice.lang.toLowerCase().startsWith(prefix));
}

function loadVoicesForPrefix(prefix: "en" | "ta"): Promise<SpeechSynthesisVoice[]> {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return Promise.resolve([]);
  const speech = window.speechSynthesis;
  const available = speech.getVoices();
  // Wait for async voiceschanged if only other-language local voices loaded synchronously.
  if (hasPrefixVoice(available, prefix)) return Promise.resolve(available);
  return new Promise<SpeechSynthesisVoice[]>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      speech.removeEventListener("voiceschanged", onChanged);
      resolve(speech.getVoices());
    };
    const onChanged = () => {
      if (hasPrefixVoice(speech.getVoices(), prefix)) finish();
    };
    const timer = window.setTimeout(finish, 1200);
    speech.addEventListener("voiceschanged", onChanged);
  });
}

function pickVoice(voices: SpeechSynthesisVoice[], language: Language): SpeechSynthesisVoice | undefined {
  if (language === "ta") {
    const taVoices = voices.filter((v) => v.lang.toLowerCase().startsWith("ta"));
    return taVoices.find((v) => v.lang.toLowerCase() === "ta-in") ?? taVoices[0];
  }
  const enVoices = voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
  return enVoices.find((v) => v.lang.toLowerCase() === "en-in")
    ?? enVoices.find((v) => v.lang.toLowerCase().startsWith("en-us") || v.lang.toLowerCase().startsWith("en-gb"))
    ?? enVoices[0];
}

async function speakCue(language: Language, key: CueKey): Promise<boolean> {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return false;
  const speech = window.speechSynthesis;
  const prefix = language === "ta" ? "ta" : "en";
  const voices = await loadVoicesForPrefix(prefix);
  const voice = pickVoice(voices, language);
  if (!voice) {
    playFallbackTone(key);
    return false;
  }

  const settledResult = await new Promise<boolean>((resolve) => {
    let settled = false;
    const settle = (value: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(value);
    };
    const timer = window.setTimeout(() => settle(false), 2500);
    try {
      if (speech.paused) speech.resume();
      if (speech.speaking || speech.pending) speech.cancel();

      const utterance = new SpeechSynthesisUtterance(t(language, cueText[key]));
      utterance.lang = voice.lang || (language === "ta" ? "ta-IN" : "en-IN");
      utterance.voice = voice;
      utterance.rate = 0.96;
      utterance.onstart = () => settle(true);
      utterance.onerror = () => settle(false);
      speech.speak(utterance);
    } catch {
      settle(false);
    }
  });
  if (!settledResult) {
    playFallbackTone(key);
  }
  return settledResult;
}

/** Speaks a movement or form cue in English or Tamil using the browser speech synthesizer. */
export async function playCue(language: Language, key: CueKey): Promise<"played" | "unavailable" | "suppressed"> {
  if (!audioUnlocked || typeof window === "undefined") return "unavailable";
  const now = Date.now();
  if (now - lastSpokenAt < 3_500 || now - (lastCueAt.get(key) ?? 0) < 7_000) return "suppressed";

  const played = await speakCue(language, key);
  const spokenAt = Date.now();
  if (!played) {
    lastSpokenAt = spokenAt;
    lastCueAt.set(key, spokenAt);
    return "unavailable";
  }
  lastSpokenAt = spokenAt;
  lastCueAt.set(key, spokenAt);
  return "played";
}
