import type { MessageKey as CoreMessageKey } from "../types";
import type { Language, MessageKey as UiMessageKey } from "./i18n";
import { t } from "./i18n";

export type CueKey = CoreMessageKey;

const cueText: Record<CueKey, UiMessageKey> = {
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

const lastCueAt = new Map<CueKey, number>();
let lastSpokenAt = 0;
let audioUnlocked = false;
let voiceListPromise: Promise<SpeechSynthesisVoice[]> | null = null;

/** Call from a user gesture so mobile browsers can play later cues. */
export async function unlockAudio(): Promise<void> {
  try {
    const AudioContextClass = window.AudioContext;
    if (AudioContextClass) {
      const context = new AudioContextClass();
      await context.resume();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      gain.gain.value = 0;
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.01);
      window.setTimeout(() => void context.close(), 80);
    }
    audioUnlocked = true;
  } catch {
    audioUnlocked = false;
  }
}

function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  const speech = window.speechSynthesis;
  const available = speech.getVoices();
  if (available.length) return Promise.resolve(available);
  voiceListPromise ??= new Promise<SpeechSynthesisVoice[]>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      speech.removeEventListener("voiceschanged", finish);
      resolve(speech.getVoices());
    };
    speech.addEventListener("voiceschanged", finish, { once: true });
    window.setTimeout(finish, 1200);
  }).finally(() => { voiceListPromise = null; });
  return voiceListPromise!;
}

async function speakFallback(language: Language, key: CueKey): Promise<boolean> {
  if (!("speechSynthesis" in window)) return false;
  const speech = window.speechSynthesis;
  const voices = await loadVoices();
  const prefix = language === "ta" ? "ta" : "en";
  const voice = voices.find((candidate) => candidate.lang.toLowerCase().startsWith(prefix));
  // Tamil without a matching voice is often rendered as unintelligible English; report it instead of silently pretending it played.
  if (!voice) return false;

  return new Promise((resolve) => {
    const utterance = new SpeechSynthesisUtterance(t(language, cueText[key]));
    utterance.lang = language === "ta" ? "ta-IN" : "en-IN";
    utterance.voice = voice;
    utterance.onstart = () => resolve(true);
    utterance.onerror = () => resolve(false);
    speech.speak(utterance);
  });
}

/** Plays a recorded cue when present and falls back to a browser voice. */
export async function playCue(language: Language, key: CueKey): Promise<"played" | "unavailable" | "suppressed"> {
  if (!audioUnlocked || typeof window === "undefined") return "unavailable";
  const now = Date.now();
  if (now - lastSpokenAt < 4_000 || now - (lastCueAt.get(key) ?? 0) < 8_000) return "suppressed";

  lastSpokenAt = now;
  lastCueAt.set(key, now);

  try {
    const audio = new Audio(`/audio/${language}/${key}.mp3`);
    await audio.play();
    return "played";
  } catch {
    return await speakFallback(language, key) ? "played" : "unavailable";
  }
}
