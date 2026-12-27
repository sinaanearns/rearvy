import type { ExecutionEvent } from "@/lib/ai/execution-events";
import { isActionableCard, type NotchCard } from "../notch-cards";
import { formatMeetingHeadline } from "../notch-format";
import type { NotchMeeting, NotchRecording, NotchReminder, NotchStatus } from "../notch-state";
import {
  clipText,
  type IslandAction,
  type IslandActivity,
  type IslandSourceId,
  type IslandStep,
} from "./island-activity";

/**
 * A source adapter turns one existing Rearvy system into island activities. The
 * adapters below only read state the dock already has (voice events, the
 * notetaker, reminders, computer tasks, approval cards); they never create a
 * second assistant or a second copy of that state.
 */
export type IslandContext = { now: number; userId: string | null };

export type IslandSourceAdapter<Input> = {
  source: IslandSourceId;
  derive(input: Input, context: IslandContext): IslandActivity[];
};

function owner(context: IslandContext): IslandActivity["owner"] {
  return context.userId ? { scope: "account", userId: context.userId } : { scope: "device" };
}

/** Maria's voice session: what she is doing and what was said. */
export type VoiceInput = {
  status: NotchStatus;
  utterance: string;
  answer: string;
  pointing: boolean;
  /** Non-actionable result cards (file or email lists, notices) shown with the reply. */
  hasResultCards: boolean;
};

export const voiceAdapter: IslandSourceAdapter<VoiceInput> = {
  source: "voice",
  derive(input, context) {
    const live = input.status !== "idle";
    const hasReply = input.answer !== "" || input.utterance !== "" || input.hasResultCards;
    if (!live && !hasReply) return [];
    const title = input.status === "listening"
      ? "Listening…"
      : input.status === "speaking"
        ? "Maria is replying"
        : input.status === "thinking"
          ? input.pointing ? "Reading your screen" : "Maria is working"
          : "Maria replied";
    const actions: IslandAction[] = live
      ? [{ id: "stop", label: "Stop", primary: true }]
      : [{ id: "dismiss", label: "Close" }];
    return [{
      id: "voice:session",
      kind: "voice",
      source: "voice",
      owner: owner(context),
      status: "active",
      title,
      detail: null,
      transcript: input.utterance || null,
      reply: input.answer || null,
      actions,
      updatedAt: context.now,
      evidence: [],
    }];
  },
};

/** Push-to-talk dictation. */
export type DictationInput = {
  phase: "idle" | "requesting" | "recording" | "transcribing" | "enhancing" | "done" | "error";
  /** When recording began, from the dock's own clock. */
  startedAt: number | null;
};

export const dictationAdapter: IslandSourceAdapter<DictationInput> = {
  source: "dictation",
  derive(input, context) {
    const { phase, startedAt } = input;
    if (phase === "recording") {
      return [{
        id: "dictation:session",
        kind: "dictation",
        source: "dictation",
        owner: { scope: "device" },
        status: "active",
        title: "Recording",
        detail: "Recording from your microphone",
        clock: { elapsedMs: startedAt === null ? 0 : Math.max(0, context.now - startedAt), asOf: context.now, running: true },
        actions: [{ id: "stop", label: "Stop", primary: true }],
        updatedAt: context.now,
        evidence: [],
      }];
    }
    if (phase === "requesting" || phase === "transcribing" || phase === "enhancing") {
      const title = phase === "requesting" ? "Starting microphone" : phase === "enhancing" ? "Enhancing your dictation" : "Transcribing";
      return [{
        id: "dictation:session",
        kind: "dictation",
        source: "dictation",
        owner: { scope: "device" },
        status: "active",
        title,
        detail: "Processing your dictation",
        actions: [],
        updatedAt: context.now,
        evidence: [],
      }];
    }
    return [];
  },
};

/** The notetaker's prompt and its recording. */
export type MeetingInput = {
  prompt: NotchMeeting | null;
  recording: NotchRecording | null;
  /** When the recording state last arrived from the desktop app. */
  recordingReceivedAt: number;
};

export const meetingAdapter: IslandSourceAdapter<MeetingInput> = {
  source: "meeting",
  derive(input, context) {
    const out: IslandActivity[] = [];
    const { recording } = input;
    if (recording) {
      const live = recording.state === "recording" || recording.state === "reconnecting";
      const title = recording.state === "starting" ? "Starting notetaker"
        : recording.state === "stopping" ? "Saving notes"
        : recording.state === "stopped" ? "Notes saved"
        : recording.state === "failed" ? clipText(recording.detail, 120) || "Notetaker stopped"
        : "Meeting notes";
      const actions: IslandAction[] = live
        ? [{ id: "stop-save", label: "Stop and save", primary: true }]
        : recording.state === "stopped"
          ? [{ id: "open-notes", label: "Open notes", primary: true }]
          : [];
      out.push({
        id: "meeting:recording",
        kind: "meeting-notes",
        source: "meeting",
        owner: { scope: "device" },
        status: recording.state === "failed" ? "failed" : "active",
        title,
        detail: recording.state === "reconnecting"
          ? "Reconnecting. Audio is still being captured on this device."
          : `Rearvy Notetaker · ${recording.app}`,
        ...(live || recording.state === "stopping"
          ? { clock: { elapsedMs: recording.elapsedMs, asOf: input.recordingReceivedAt, running: live } }
          : {}),
        actions,
        updatedAt: context.now,
        evidence: [],
      });
    }
    if (input.prompt) {
      out.push({
        id: "meeting:prompt",
        kind: "meeting-notes",
        source: "meeting",
        owner: { scope: "device" },
        status: "waiting",
        title: formatMeetingHeadline(input.prompt.app),
        detail: "Should I start the notetaker?",
        actions: [
          { id: "start-notetaker", label: "Start notetaker", primary: true },
          { id: "start-copilot", label: "Silent copilot" },
          { id: "not-now", label: "Not now" },
        ],
        updatedAt: context.now,
        evidence: [],
      });
    }
    return out;
  },
};

/**
 * Cards that wait for the user. The expanded view draws the existing card
 * components with their own controls, so this adapter never carries actions.
 */
export type ApprovalInput = { cards: readonly NotchCard[] };

export const approvalAdapter: IslandSourceAdapter<ApprovalInput> = {
  source: "approval",
  derive(input, context) {
    const waiting = input.cards.filter(isActionableCard);
    if (waiting.length === 0) return [];
    return [{
      id: "approval:cards",
      kind: "approval",
      source: "approval",
      owner: owner(context),
      status: "waiting",
      title: "Your approval is needed",
      detail: waiting.length === 1 ? "1 item is waiting for your decision." : `${waiting.length} items are waiting for your decision.`,
      actions: [],
      updatedAt: context.now,
      evidence: [],
    }];
  },
};

/** Reminders that are due, and ones due within the next hour. */
export type ReminderInput = {
  due: readonly NotchReminder[];
  upcoming: ReadonlyArray<{ id: string; text: string; remindAt: string }>;
  /** Server time minus local time, so the countdown follows the server's clock. */
  skewMs: number;
};

export const UPCOMING_WINDOW_MS = 60 * 60 * 1000;

export const reminderAdapter: IslandSourceAdapter<ReminderInput> = {
  source: "reminder",
  derive(input, context) {
    const out = new Map<string, IslandActivity>();
    const common = {
      kind: "reminder" as const,
      source: "reminder" as const,
      owner: owner(context),
      actions: [
        { id: "snooze" as const, label: "Snooze 10 min", primary: true },
        { id: "complete" as const, label: "Done" },
      ],
      updatedAt: context.now,
      evidence: [] as IslandActivity["evidence"],
    };
    for (const reminder of input.due) {
      const dueAt = Date.parse(reminder.remindIso) - input.skewMs;
      out.set(reminder.id, {
        ...common,
        id: `reminder:${reminder.id}`,
        status: "waiting",
        title: clipText(reminder.text, 120),
        detail: "Reminder",
        dueAt: Number.isFinite(dueAt) ? dueAt : context.now,
      });
    }
    for (const reminder of input.upcoming) {
      if (out.has(reminder.id)) continue;
      const dueAt = Date.parse(reminder.remindAt) - input.skewMs;
      // Reminders that are due arrive through `due`, when the dock's own timer fires. This list
      // only adds ones that are still ahead, so a snoozed reminder cannot reappear as due.
      if (!Number.isFinite(dueAt) || dueAt <= context.now || dueAt - context.now > UPCOMING_WINDOW_MS) continue;
      out.set(reminder.id, {
        ...common,
        id: `reminder:${reminder.id}`,
        // Not due yet, so nothing is demanded of the user.
        status: "active",
        title: clipText(reminder.text, 120),
        detail: "Reminder",
        dueAt,
      });
    }
    return Array.from(out.values());
  },
};

/** The state broadcast by the desktop computer-task session. */
export type ComputerTaskInput = {
  userId: string;
  sessionId: string;
  chatId?: string;
  state: string;
  currentStepName?: string;
  completedSteps?: unknown[];
  approval?: unknown;
  startedAt?: string;
  summary?: string | null;
  error?: string | null;
};

/** Validates the task state the desktop app forwards to the notch. */
export function parseComputerTaskState(raw: unknown): ComputerTaskInput | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const userId = typeof value.userId === "string" ? value.userId : "";
  const sessionId = typeof value.sessionId === "string" ? value.sessionId : "";
  if (!userId || userId.length > 128 || !/^[a-f0-9]{64}$/.test(sessionId) || typeof value.state !== "string") return null;
  return {
    userId,
    sessionId,
    state: value.state.slice(0, 32),
    chatId: typeof value.chatId === "string" && value.chatId.length <= 200 ? value.chatId : undefined,
    currentStepName: clipText(value.currentStepName, 140) || undefined,
    completedSteps: Array.isArray(value.completedSteps) ? value.completedSteps.slice(-6) : [],
    startedAt: typeof value.startedAt === "string" ? value.startedAt : undefined,
    summary: clipText(value.summary, 300) || null,
    error: clipText(value.error, 300) || null,
  };
}

const COMPUTER_ACTIVE = new Set(["starting", "running", "paused", "pending-approval"]);

function stepLabel(step: unknown): string {
  if (typeof step === "string") return clipText(step, 140);
  if (step && typeof step === "object") {
    const record = step as Record<string, unknown>;
    return clipText(record.name ?? record.label ?? record.title, 140);
  }
  return "";
}

/**
 * The agent's own step counter is a placeholder (a fixed 100), so progress is
 * not reported. The current step and elapsed time are real.
 */
export const computerTaskAdapter: IslandSourceAdapter<ComputerTaskInput | null> = {
  source: "computer-task",
  derive(input, context) {
    if (!input || input.userId !== context.userId) return [];
    const failed = input.state === "failed";
    if (!COMPUTER_ACTIVE.has(input.state) && !failed) return [];
    const startedAt = input.startedAt ? Date.parse(input.startedAt) : NaN;
    const done: IslandStep[] = (input.completedSteps ?? [])
      .map(stepLabel)
      .filter(Boolean)
      .slice(-6)
      .map((label) => ({ label, state: "done" as const }));
    const current = clipText(input.currentStepName, 140);
    const steps: IslandStep[] = [...done, ...(current && !failed ? [{ label: current, state: "current" as const }] : [])];
    const needsApproval = input.state === "pending-approval";
    const paused = input.state === "paused";
    const actions: IslandAction[] = failed
      ? []
      : needsApproval
        ? [{ id: "review", label: "Review", primary: true }, { id: "stop", label: "Stop" }]
        : [
            paused ? { id: "resume", label: "Resume", primary: true } : { id: "pause", label: "Pause" },
            { id: "stop", label: "Stop" },
          ];
    return [{
      id: `computer-task:${input.sessionId}`,
      kind: needsApproval ? "approval" : "ai-work",
      source: "computer-task",
      owner: { scope: "account", userId: input.userId },
      status: failed ? "failed" : needsApproval ? "waiting" : paused ? "paused" : "active",
      title: failed ? "Computer task failed" : needsApproval ? "Your approval is needed" : paused ? "Computer task paused" : "Working on your computer",
      detail: failed ? clipText(input.error, 300) || "The task stopped before it finished." : current || null,
      steps: steps.length > 0 ? steps : undefined,
      ...(Number.isFinite(startedAt) && !failed
        ? { clock: { elapsedMs: Math.max(0, context.now - startedAt), asOf: context.now, running: !paused && !needsApproval } }
        : {}),
      actions,
      updatedAt: context.now,
      evidence: [],
    }];
  },
};

/**
 * The tools Rearvy is running for the reply in progress. Progress is never a
 * percentage: the tool count is not known in advance, so the island shows the
 * current step, the steps already done and the elapsed time, all real.
 */
export type WorkInput = { events: readonly ExecutionEvent[]; startedAt: number | null };

const WORK_STEP_LIMIT = 6;

export const workAdapter: IslandSourceAdapter<WorkInput | null> = {
  source: "work",
  derive(input, context) {
    if (!input || input.events.length === 0) return [];
    // One entry per call: the latest event for that call decides its state.
    const latest = new Map<string, ExecutionEvent>();
    for (const event of input.events) latest.set(event.callId, event);
    const calls = [...latest.values()];
    const failed = calls.find((event) => event.type === "failed");
    const waiting = calls.some((event) => event.type === "approval_required");
    const running = calls.filter((event) => event.type === "tool_called");
    // Approval has its own card; a finished run with nothing left to do is not news.
    if (waiting || (!failed && running.length === 0)) return [];

    const steps: IslandStep[] = calls.slice(-WORK_STEP_LIMIT).map((event) => ({
      label: event.label,
      state: event.type === "tool_called" ? "current" : "done",
    }));
    const current = running[running.length - 1];
    return [{
      id: "work:reply",
      kind: "ai-work",
      source: "work",
      owner: owner(context),
      status: failed && running.length === 0 ? "failed" : "active",
      title: failed && running.length === 0 ? "A step did not finish" : "Working on it",
      detail: failed && running.length === 0 ? clipText(failed.type === "failed" ? failed.message : "", 300) || null : current?.label ?? null,
      steps,
      ...(input.startedAt !== null
        ? { clock: { elapsedMs: Math.max(0, context.now - input.startedAt), asOf: context.now, running: running.length > 0 } }
        : {}),
      actions: [],
      updatedAt: context.now,
      evidence: [],
    }];
  },
};
