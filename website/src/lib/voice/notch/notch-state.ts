import { isActionableCard, type NotchCard } from "./notch-cards";

/**
 * What Maria's notch is showing, as plain data. The dock feeds it events (the
 * user spoke, a reply arrived, a card was acted on, a reminder came due) and the
 * notch components draw whatever state results. Keeping it pure means the rules
 * below are covered by unit tests and not only by looking at the screen.
 */

export type NotchStatus = "idle" | "listening" | "thinking" | "speaking";
export type NotchVoiceState = "idle" | "connecting" | "listening" | "speaking" | "working";
export type NotchToastKind = "email-sent" | "draft-saved" | "event-created" | "done" | "error";

export type NotchToast = { id: number; kind: NotchToastKind; label: string };
export type NotchReminder = { id: string; text: string; remindIso: string };
/** A live meeting the desktop app noticed, waiting for the user to start the notetaker. */
export type NotchMeeting = { app: string };
/** The notetaker's recording, reported by the desktop app while it runs. */
export type NotchRecording = {
  state: "starting" | "recording" | "reconnecting" | "stopping" | "stopped" | "failed";
  app: string;
  elapsedMs: number;
  /** Microphone/system audio level, 0 to 1. */
  level: number;
  detail: string | null;
};

export type NotchState = {
  open: boolean;
  status: NotchStatus;
  /** What the user said, shown as the first line of the panel. */
  utterance: string;
  /** Maria's short written answer. */
  answer: string;
  /** Maria is reading the screen under the cursor. */
  pointing: boolean;
  cards: NotchCard[];
  /** A card button was pressed and its request is in flight. */
  busyCardId: string | null;
  cardError: { cardId: string; message: string } | null;
  toast: NotchToast | null;
  /** Reminders that have come due and are waiting for the user. */
  reminders: NotchReminder[];
  /** Set while the desktop app is asking whether to take notes. */
  meeting: NotchMeeting | null;
  recording: NotchRecording | null;
  toastSeq: number;
};

export type NotchAction =
  | { type: "session-start" }
  | { type: "voice"; state: NotchVoiceState }
  | { type: "utterance"; text: string }
  | { type: "thinking"; pointing: boolean }
  | { type: "result"; answer: string; cards: NotchCard[] }
  | { type: "cards"; cards: NotchCard[] }
  | { type: "card-busy"; cardId: string | null }
  | { type: "card-error"; cardId: string; message: string }
  | { type: "card-complete"; cardId: string; toast: { kind: NotchToastKind; label: string } }
  | { type: "toast"; kind: NotchToastKind; label: string }
  | { type: "toast-clear"; id: number }
  | { type: "answer-clear" }
  | { type: "dismiss" }
  | { type: "reminder-due"; reminder: NotchReminder }
  | { type: "reminder-clear"; id: string }
  | { type: "meeting-detected"; app: string }
  | { type: "meeting-clear" }
  | { type: "recording-update"; recording: NotchRecording | null };

export const initialNotchState: NotchState = {
  open: false,
  status: "idle",
  utterance: "",
  answer: "",
  pointing: false,
  cards: [],
  busyCardId: null,
  cardError: null,
  toast: null,
  reminders: [],
  meeting: null,
  recording: null,
  toastSeq: 0,
};

const MAX_WAITING_REMINDERS = 5;

function statusFromVoice(state: NotchVoiceState): NotchStatus {
  if (state === "connecting" || state === "listening") return "listening";
  if (state === "working") return "thinking";
  if (state === "speaking") return "speaking";
  return "idle";
}

export function notchReducer(state: NotchState, action: NotchAction): NotchState {
  switch (action.type) {
    case "session-start":
      // A draft still waiting for a yes survives a new wake, so the user can
      // wake Maria and say "send it".
      return {
        ...state,
        open: true,
        status: "listening",
        utterance: "",
        answer: "",
        pointing: false,
        cards: state.cards.filter(isActionableCard),
        cardError: null,
      };

    case "voice": {
      const status = statusFromVoice(action.state);
      return { ...state, status, open: state.open || status !== "idle" };
    }

    case "utterance":
      return { ...state, open: true, utterance: action.text, answer: "", cardError: null };

    case "thinking":
      return { ...state, open: true, status: "thinking", pointing: action.pointing };

    case "result": {
      // A reply with its own cards replaces what was shown. A reply without any
      // (a quick factual answer) must not silently discard a draft that is still
      // waiting for the user's decision.
      const cards = action.cards.length > 0 ? action.cards : state.cards.filter(isActionableCard);
      return {
        ...state,
        open: true,
        answer: action.answer,
        cards,
        pointing: false,
        busyCardId: null,
        cardError: null,
      };
    }

    case "cards":
      return { ...state, cards: action.cards, busyCardId: null };

    case "card-busy":
      return { ...state, busyCardId: action.cardId, cardError: null };

    case "card-error":
      return { ...state, busyCardId: null, cardError: { cardId: action.cardId, message: action.message } };

    case "card-complete": {
      const id = state.toastSeq + 1;
      const cards = state.cards.filter((card) => card.id !== action.cardId);
      const completedLastCard = cards.length === 0 && state.cards.some((card) => card.id === action.cardId);
      return {
        ...state,
        ...(completedLastCard ? {
          open: false,
          status: state.status === "thinking" ? "idle" : state.status,
          utterance: "",
          answer: "",
          pointing: false,
        } : {}),
        cards,
        busyCardId: null,
        cardError: null,
        toast: { id, ...action.toast },
        toastSeq: id,
      };
    }

    case "toast": {
      const id = state.toastSeq + 1;
      return { ...state, toast: { id, kind: action.kind, label: action.label }, toastSeq: id };
    }

    case "toast-clear":
      // A stale timer from an earlier toast must not clear the current one.
      return state.toast?.id === action.id ? { ...state, toast: null } : state;

    case "answer-clear":
      return state.cards.length > 0 ? { ...state, answer: "" } : { ...state, answer: "", utterance: "", open: false };

    case "dismiss":
      return {
        ...state,
        open: false,
        status: "idle",
        utterance: "",
        answer: "",
        pointing: false,
        cards: [],
        busyCardId: null,
        cardError: null,
      };

    case "reminder-due": {
      if (state.reminders.some((reminder) => reminder.id === action.reminder.id)) return state;
      return { ...state, reminders: [...state.reminders, action.reminder].slice(0, MAX_WAITING_REMINDERS) };
    }

    case "reminder-clear":
      return { ...state, reminders: state.reminders.filter((reminder) => reminder.id !== action.id) };

    case "meeting-detected":
      return { ...state, meeting: { app: action.app } };

    case "recording-update":
      return { ...state, recording: action.recording };

    case "meeting-clear":
      return state.meeting === null ? state : { ...state, meeting: null };
  }
}

/** The panel is drawn while anything is happening or waiting to be read. */
export function isNotchPanelVisible(state: NotchState): boolean {
  return (
    state.open ||
    state.status !== "idle" ||
    state.cards.length > 0 ||
    state.answer !== "" ||
    state.toast !== null ||
    state.meeting !== null
  );
}

/** True when the notch has something on screen that the user can click. */
export function isNotchInteractive(state: NotchState): boolean {
  return isNotchPanelVisible(state) || state.reminders.length > 0 || state.recording !== null;
}

/** Cards the user can still act on, for matching spoken commands. */
export function pendingCards(state: NotchState): NotchCard[] {
  return state.cards.filter(isActionableCard);
}
