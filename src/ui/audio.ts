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

function speakFallback(language: Language, key: CueKey) {
  if (!("speechSynthesis" in window)) return;
  const utterance = new SpeechSynthesisUtterance(t(language, cueText[key]));
  utterance.lang = language === "ta" ? "ta-IN" : "en-IN";
  const voice = window.speechSynthesis
    .getVoices()
    .find((candidate) => candidate.lang.toLowerCase().startsWith(language === "ta" ? "ta" : "en"));
  if (language === "ta" && !voice) return;
  if (voice) utterance.voice = voice;
  window.speechSynthesis.speak(utterance);
}

/** Plays a recorded cue when present and falls back to available speech. */
export async function playCue(language: Language, key: CueKey): Promise<void> {
  if (!audioUnlocked || typeof window === "undefined") return;
  const now = Date.now();
  if (now - lastSpokenAt < 4_000 || now - (lastCueAt.get(key) ?? 0) < 8_000) return;

  lastSpokenAt = now;
  lastCueAt.set(key, now);

  try {
    const audio = new Audio(`/audio/${language}/${key}.mp3`);
    await audio.play();
  } catch {
    speakFallback(language, key);
  }
}
