import { createHash } from "node:crypto";

/**
 * Opt-in reviews of the apps an owner connected, turned into suggestions.
 *
 * Nothing here calls a model or an app: it judges records that were already
 * fetched with plain, explainable rules, and every suggestion carries the
 * reason it exists, what was checked, and a link to the source. A suggestion is
 * only a nudge; it never acts. Quiet hours and a daily limit keep it from
 * becoming noise.
 */

export type ReviewApp = "gmail" | "calendar";

export type ReviewPrefs = {
  enabled: boolean;
  /** Local hour (0-23) quiet hours begin and end; equal means no quiet hours. */
  quietStartHour: number;
  quietEndHour: number;
  timezone: string;
  apps: Record<ReviewApp, boolean>;
};

export const DEFAULT_REVIEW_PREFS: ReviewPrefs = {
  enabled: false,
  quietStartHour: 21,
  quietEndHour: 8,
  timezone: "UTC",
  apps: { gmail: true, calendar: true },
};

/** Most suggestions one review pass creates, and most per local day. */
export const MAX_PER_REVIEW = 2;
export const MAX_PER_DAY = 5;
/** Least time between two reviews of the same account. */
export const MIN_REVIEW_GAP_MS = 3 * 3_600_000;

function validTimezone(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function hour(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 23 ? value : fallback;
}

/** Reads stored or submitted preferences; anything unusable falls back to the safe default (off). */
export function normalizeReviewPrefs(input: unknown): ReviewPrefs {
  const value = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const apps = value.apps && typeof value.apps === "object" ? (value.apps as Record<string, unknown>) : {};
  return {
    enabled: value.enabled === true,
    quietStartHour: hour(value.quietStartHour, DEFAULT_REVIEW_PREFS.quietStartHour),
    quietEndHour: hour(value.quietEndHour, DEFAULT_REVIEW_PREFS.quietEndHour),
    timezone: validTimezone(value.timezone) ? value.timezone : DEFAULT_REVIEW_PREFS.timezone,
    apps: { gmail: apps.gmail !== false, calendar: apps.calendar !== false },
  };
}

export function localHour(timezone: string, now: Date) {
  const formatted = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", hourCycle: "h23" }).format(now);
  return Number(formatted) % 24;
}

/** Local calendar day as YYYY-MM-DD, used to count today's suggestions. */
export function localDay(timezone: string, now: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function isQuietHour(prefs: ReviewPrefs, now: Date) {
  const { quietStartHour: start, quietEndHour: end } = prefs;
  if (start === end) return false;
  const current = localHour(prefs.timezone, now);
  return start < end ? current >= start && current < end : current >= start || current < end;
}

export type ReviewEvidence = { id: string; kind: "email" | "record"; label: string; href: string | null; source: string };

export type ReviewCandidate = {
  /** Stable per thing being suggested, so a dismissal and a repeat both resolve to it. */
  key: string;
  /** Changes when the thing changes materially (a new message arrived), allowing a fresh nudge. */
  fingerprint: string;
  app: ReviewApp;
  title: string;
  why: string;
  observed: string[];
  checked: string[];
  nextStep: string;
  evidence: ReviewEvidence[];
};

function hashOf(...parts: string[]) {
  return createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 32);
}

function clip(value: string, max: number) {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export type MailItem = {
  threadId: string;
  from: string;
  subject: string;
  snippet: string;
  receivedAt: Date;
};

const REQUEST_WORDS = /\b(please|can you|could you|would you|need|urgent|asap|invoice|quote|proposal|follow(?:ing)? up|deadline|waiting)\b/i;
const MIN_AGE_MS = 6 * 3_600_000;
const MAX_AGE_MS = 72 * 3_600_000;

function addressOf(from: string) {
  return (/<([^<>\s]+@[^<>\s]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase();
}

function nameOf(from: string) {
  const name = from.replace(/<[^>]*>/, "").replace(/["']/g, "").trim();
  return name || addressOf(from);
}

/**
 * Messages that look like they are waiting on the owner: from someone else,
 * 6 to 72 hours old, asking a question or making a request, with no later reply
 * from the owner in the same thread.
 */
export function reviewMail(items: MailItem[], context: { now: Date; ownerAddresses: string[] }): ReviewCandidate[] {
  const owner = new Set(context.ownerAddresses.map((address) => address.toLowerCase()));
  const repliedAfter = new Map<string, number>();
  for (const item of items) {
    if (owner.has(addressOf(item.from))) {
      repliedAfter.set(item.threadId, Math.max(repliedAfter.get(item.threadId) ?? 0, item.receivedAt.getTime()));
    }
  }

  const waiting = items
    .filter((item) => {
      if (owner.has(addressOf(item.from))) return false;
      const age = context.now.getTime() - item.receivedAt.getTime();
      if (age < MIN_AGE_MS || age > MAX_AGE_MS) return false;
      if ((repliedAfter.get(item.threadId) ?? 0) > item.receivedAt.getTime()) return false;
      const text = `${item.subject} ${item.snippet}`;
      return text.includes("?") || REQUEST_WORDS.test(text);
    })
    .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime());

  const seen = new Set<string>();
  const candidates: ReviewCandidate[] = [];
  for (const item of waiting) {
    if (seen.has(item.threadId)) continue;
    seen.add(item.threadId);
    const hours = Math.round((context.now.getTime() - item.receivedAt.getTime()) / 3_600_000);
    const who = nameOf(item.from);
    const key = `gmail:${item.threadId}`;
    candidates.push({
      key,
      fingerprint: hashOf(key, item.receivedAt.toISOString()),
      app: "gmail",
      title: `Reply to ${clip(who, 40)}: ${clip(item.subject || "(no subject)", 60)}`,
      why: `${who} wrote ${hours} hours ago with a question or request, and there is no reply from you in that thread.`,
      observed: [`Subject: ${clip(item.subject || "(no subject)", 100)}`, `Received ${hours} hours ago`, `Preview: ${clip(item.snippet, 140)}`],
      checked: ["Your synced inbox messages from the last 3 days", "Whether you replied in the same thread"],
      nextStep: "Ask your agent to draft a reply, then review it before anything is sent.",
      evidence: [
        {
          id: key,
          kind: "email",
          label: clip(item.subject || "(no subject)", 80),
          href: `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(item.threadId)}`,
          source: "Gmail",
        },
      ],
    });
  }
  return candidates;
}

export type CalendarItem = {
  id: string;
  title: string;
  start: Date;
  allDay: boolean;
  description: string;
  attendeeCount: number;
  link: string | null;
  declined: boolean;
};

const MIN_AHEAD_MS = 2 * 3_600_000;
const MAX_AHEAD_MS = 24 * 3_600_000;

/** Upcoming meetings with other people and no agenda written anywhere on the event. */
export function reviewCalendar(items: CalendarItem[], context: { now: Date }): ReviewCandidate[] {
  return items
    .filter((item) => {
      if (item.allDay || item.declined || item.attendeeCount < 2) return false;
      const ahead = item.start.getTime() - context.now.getTime();
      return ahead >= MIN_AHEAD_MS && ahead <= MAX_AHEAD_MS && item.description.trim().length < 20;
    })
    .sort((a, b) => a.start.getTime() - b.start.getTime())
    .map((item) => {
      const hours = Math.round((item.start.getTime() - context.now.getTime()) / 3_600_000);
      const key = `calendar:${item.id}`;
      return {
        key,
        fingerprint: hashOf(key, item.start.toISOString()),
        app: "calendar" as const,
        title: `Prepare for ${clip(item.title || "your meeting", 70)}`,
        why: `It starts in about ${hours} hours with ${item.attendeeCount - 1} other ${item.attendeeCount - 1 === 1 ? "person" : "people"}, and the event has no agenda.`,
        observed: [`Starts in about ${hours} hours`, `${item.attendeeCount} attendees`, "No agenda or notes on the event"],
        checked: ["Your calendar events for the next 24 hours"],
        nextStep: "Ask your agent for a short brief of who is attending and what to cover.",
        evidence: [{ id: key, kind: "record" as const, label: clip(item.title || "Calendar event", 80), href: item.link, source: "Google Calendar" }],
      };
    });
}
