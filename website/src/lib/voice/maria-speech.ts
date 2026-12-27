export const MARIA_NAME = "Maria";
export const MARIA_FIRST_RUN_GREETING =
  "Hello, I'm Maria, your Rearvy assistant. I can answer questions and help you get work done. What would you like help with?";
export const MARIA_GREETING_STORAGE_KEY = "rearvy.maria.first-run-greeting.v1";

const GREETING_RESERVATION_TTL_MS = 30_000;
const MAX_SPOKEN_RESPONSE_LENGTH = 1_400;
const WAKE_ACKNOWLEDGMENT_TIMEOUT_MS = 4_000;
const MARIA_WAKE_ACKNOWLEDGMENT = "Yes, I'm here.";
const PREFERRED_VOICE_PATTERN =
  /female|woman|zira|jenny|aria|samantha|hazel|susan|karen|victoria|neerja|heera|kajal/i;

type GreetingStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type MariaSpeechCallbacks = {
  onStart?: () => void;
  onEnd?: () => void;
  onError?: () => void;
};

export function reserveMariaGreeting(
  storage: GreetingStorage,
  now = Date.now()
): string | null {
  try {
    const current = storage.getItem(MARIA_GREETING_STORAGE_KEY);
    if (current === "spoken") return null;

    if (current?.startsWith("pending:")) {
      const pendingAt = Number(current.split(":")[1]);
      if (
        Number.isFinite(pendingAt) &&
        now >= pendingAt &&
        now - pendingAt < GREETING_RESERVATION_TTL_MS
      ) {
        return null;
      }
    }

    const reservation = `pending:${now}:${Math.random().toString(36).slice(2)}`;
    storage.setItem(MARIA_GREETING_STORAGE_KEY, reservation);
    return reservation;
  } catch {
    return null;
  }
}

export function markMariaGreetingSpoken(
  storage: GreetingStorage,
  reservation: string
): void {
  try {
    if (storage.getItem(MARIA_GREETING_STORAGE_KEY) === reservation) {
      storage.setItem(MARIA_GREETING_STORAGE_KEY, "spoken");
    }
  } catch {
    // A greeting should still play when browser storage is unavailable.
  }
}

export function releaseMariaGreeting(
  storage: GreetingStorage,
  reservation: string
): void {
  try {
    if (storage.getItem(MARIA_GREETING_STORAGE_KEY) === reservation) {
      storage.removeItem(MARIA_GREETING_STORAGE_KEY);
    }
  } catch {
    // Storage is best-effort; speech errors should not escape into the UI.
  }
}

export function prepareMariaSpeechText(text: string): string {
  const normalized = text
    .replace(/```[\s\S]*?```/g, " Code example is shown on screen. ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/[^\s)]+/g, "link")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/[>*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (normalized.length <= MAX_SPOKEN_RESPONSE_LENGTH) return normalized;

  const suffix = " I left the rest of my answer on screen.";
  return `${normalized.slice(0, MAX_SPOKEN_RESPONSE_LENGTH - suffix.length).trimEnd()}${suffix}`;
}

let mariaSilent = false;

/** While the silent meeting copilot is on, Maria never speaks aloud. */
export function setMariaSilent(silent: boolean): void {
  mariaSilent = silent;
  if (silent) cancelMariaSpeech();
}

export function isMariaSilent(): boolean {
  return mariaSilent;
}

export function speakMariaText(
  text: string,
  callbacks: MariaSpeechCallbacks = {}
): boolean {
  if (
    mariaSilent ||
    typeof window === "undefined" ||
    typeof window.speechSynthesis?.speak !== "function" ||
    typeof SpeechSynthesisUtterance === "undefined"
  ) {
    return false;
  }

  const preparedText = prepareMariaSpeechText(text);
  if (!preparedText) return false;

  try {
    const synthesis = window.speechSynthesis;
    const utterance = new SpeechSynthesisUtterance(preparedText);
    const preferredVoice = synthesis
      .getVoices()
      .find((voice) => PREFERRED_VOICE_PATTERN.test(voice.name));

    utterance.lang = navigator.language || "en-IN";
    utterance.rate = 0.98;
    utterance.pitch = 1.04;
    if (preferredVoice) utterance.voice = preferredVoice;
    utterance.onstart = () => callbacks.onStart?.();
    utterance.onend = () => callbacks.onEnd?.();
    utterance.onerror = () => callbacks.onError?.();

    synthesis.cancel();
    synthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

/** Acknowledge a wake phrase before opening the live microphone session. */
export function speakMariaWakeAcknowledgment(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);

  return new Promise((resolve) => {
    let started = false;
    let settled = false;
    const finish = (spoken: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      resolve(spoken);
    };
    const timeout = window.setTimeout(() => {
      // A late speech start must not overlap the provider's fallback greeting.
      cancelMariaSpeech();
      finish(started);
    }, WAKE_ACKNOWLEDGMENT_TIMEOUT_MS);

    const queued = speakMariaText(MARIA_WAKE_ACKNOWLEDGMENT, {
      onStart: () => { if (!settled) started = true; },
      onEnd: () => finish(true),
      onError: () => {
        if (settled) return;
        finish(false);
        cancelMariaSpeech();
      },
    });
    if (!queued) finish(false);
  });
}

export function cancelMariaSpeech(): void {
  try {
    if (typeof window !== "undefined") {
      window.speechSynthesis?.cancel();
    }
  } catch {
    // Cancelling audio is best-effort while a window is closing.
  }
}
