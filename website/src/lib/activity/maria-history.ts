/**
 * Maria's history: only what was said between the person and Maria. Tool calls,
 * tool results and reasoning are never part of it, and neither are empty turns,
 * so the list reads like a conversation rather than a log of actions.
 */

import type { AiActivity } from "./ai-activity";

export type MariaStoredMessage = {
  id: string;
  role?: unknown;
  content?: unknown;
  parts?: unknown;
  created_at?: unknown;
};

export type MariaHistoryItem = {
  id: string;
  speaker: "you" | "maria";
  text: string;
  created_at: string;
};

const MAX_TEXT = 600;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function createdAt(value: unknown): string | null {
  const date =
    typeof value === "string" || typeof value === "number"
      ? new Date(value)
      : isRecord(value) && typeof value.seconds === "number"
        ? new Date(value.seconds * 1000)
        : isRecord(value) && typeof (value as { toDate?: unknown }).toDate === "function"
          ? (value as { toDate(): Date }).toDate()
          : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

/** The spoken or typed text of a message: its text parts, or its plain content. Never tool output. */
export function messageText(message: Pick<MariaStoredMessage, "content" | "parts">): string {
  if (Array.isArray(message.parts)) {
    const text = message.parts
      .filter((part): part is Record<string, unknown> => isRecord(part) && part.type === "text" && typeof part.text === "string")
      .map((part) => String(part.text).trim())
      .filter(Boolean)
      .join("\n\n");
    if (text) return text;
  }
  return typeof message.content === "string" ? message.content.trim() : "";
}

export function toMariaHistoryItem(message: MariaStoredMessage): MariaHistoryItem | null {
  const speaker = message.role === "user" ? "you" : message.role === "assistant" ? "maria" : null;
  const at = createdAt(message.created_at);
  const text = messageText(message);
  if (!speaker || !at || !text) return null;
  return { id: message.id, speaker, text: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text, created_at: at };
}

/** Conversation turns, newest first, optionally narrowed by a search. */
export function selectMariaHistory(messages: readonly MariaStoredMessage[], options: { query?: string; limit?: number } = {}): MariaHistoryItem[] {
  const needle = (options.query ?? "").trim().toLowerCase();
  return messages
    .map(toMariaHistoryItem)
    .filter((item): item is MariaHistoryItem => item !== null)
    .filter((item) => !needle || item.text.toLowerCase().includes(needle))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, Math.max(1, Math.min(options.limit ?? 100, 200)));
}

/**
 * The list view groups timed entries (`groupActivities`), so each turn is shown as
 * one entry, with who said it kept in `source`.
 */
export function mariaHistoryToActivities(turns: readonly MariaHistoryItem[]): AiActivity[] {
  return turns.map((turn) => ({
    id: turn.id,
    kind: "chat",
    title: turn.text,
    detail: null,
    status: "done",
    source: turn.speaker,
    created_at: turn.created_at,
  }));
}
