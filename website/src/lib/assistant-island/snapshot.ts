import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { isMissingFirestoreIndexError } from "@/lib/assistant-alerts-resilience";
import { toUserFacingError } from "@/lib/work/user-facing-error";
import {
  clipText,
  type IslandActivity,
  type IslandEvidence,
  type IslandSuggestion,
} from "@/lib/voice/notch/island/island-activity";
import { sanitizeEvidence, sanitizeSuggestion } from "@/lib/voice/notch/island/island-wire";
import { isSuppressed, loadDismissals } from "./dismissals";

/**
 * The cloud half of the island. It reads what Rearvy already stores (assistant
 * alerts, business insights, automation runs and, when a calendar is connected,
 * the next hour of events) and returns typed activities for the signed-in user.
 * It creates nothing and calls no model: a suggestion exists only because an
 * existing check or alert already produced it.
 */
export const SNAPSHOT_STALE_AFTER_MS = 10 * 60 * 1000;
const SUGGESTION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const LEGACY_WARNING_WINDOW_MS = 24 * 60 * 60 * 1000;
const FAILED_RUN_WINDOW_MS = 60 * 60 * 1000;
const UPCOMING_WINDOW_MS = 60 * 60 * 1000;
const MAX_SUGGESTIONS = 3;
/** Newest documents read per collection per snapshot. Three suggestions are shown, so a few more than that is enough. */
const SNAPSHOT_READ_LIMIT = 10;

export type CalendarEventLite = {
  id: string;
  title: string;
  startsAt: number;
  link: string | null;
};

export type SnapshotDeps = {
  db: Firestore;
  userId: string;
  now: number;
  /** Next-hour events from an explicitly connected calendar; omit when none is connected. */
  loadCalendarEvents?: (range: { from: number; to: number }) => Promise<CalendarEventLite[]>;
  warn?: (message: string, error: unknown) => void;
};

export type IslandSnapshot = {
  userId: string;
  generatedAt: string;
  activities: IslandActivity[];
};

type Doc = Record<string, unknown>;

function millis(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (value && typeof value === "object" && typeof (value as { toMillis?: unknown }).toMillis === "function") {
    return (value as { toMillis: () => number }).toMillis();
  }
  return 0;
}

function hash(...parts: string[]): string {
  const h = createHash("sha256");
  for (const part of parts) h.update(part).update("\0");
  return h.digest("hex").slice(0, 32);
}

/** Reads the user's most recent documents; tolerates a missing composite index. */
async function recentDocs(db: Firestore, collection: string, userId: string, orderField: string, limit: number) {
  const base = db.collection(collection).where("user_id", "==", userId);
  try {
    const snapshot = await base.orderBy(orderField, "desc").limit(limit).get();
    return snapshot.docs.map((doc) => ({ id: doc.id, data: doc.data() as Doc }));
  } catch (error) {
    if (!isMissingFirestoreIndexError(error)) throw error;
    const snapshot = await base.limit(Math.max(limit * 4, 50)).get();
    return snapshot.docs
      .map((doc) => ({ id: doc.id, data: doc.data() as Doc }))
      .sort((a, b) => millis(b.data[orderField]) - millis(a.data[orderField]))
      .slice(0, limit);
  }
}

export type Candidate = { activity: IslandActivity; key: string; fingerprint: string };

function suggestionActivity(params: {
  id: string;
  source: "alert" | "insight";
  title: string;
  detail: string;
  updatedAt: number;
  userId: string;
  evidence: IslandEvidence[];
  suggestion: IslandSuggestion;
  severe: boolean;
}): Candidate {
  return {
    key: params.suggestion.key,
    fingerprint: params.suggestion.fingerprint,
    activity: {
      id: params.id,
      kind: "suggestion",
      source: params.source,
      owner: { scope: "account", userId: params.userId },
      status: "waiting",
      title: clipText(params.title, 120),
      detail: clipText(params.detail, 400) || null,
      actions: [
        { id: "review", label: "Review", primary: true },
        { id: "start", label: "Start" },
        { id: "later", label: "Later" },
        { id: "dismiss", label: "Dismiss" },
      ],
      updatedAt: params.updatedAt,
      staleAfterMs: SNAPSHOT_STALE_AFTER_MS,
      evidence: params.evidence,
      suggestion: params.suggestion,
      ...(params.severe ? { urgent: true } : {}),
    },
  };
}

export function alertCandidates(rows: Array<{ id: string; data: Doc }>, userId: string, now: number): Candidate[] {
  const out: Candidate[] = [];
  for (const { id, data } of rows) {
    if (data.user_id !== userId || data.is_read !== false) continue;
    const created = millis(data.created_at);
    if (created === 0 || now - created > SUGGESTION_WINDOW_MS) continue;
    const title = clipText(data.title, 120);
    if (!title) continue;
    const summary = clipText(toUserFacingError(typeof data.summary === "string" ? data.summary : ""), 400);
    const suggestion = sanitizeSuggestion(data.suggestion);
    if (suggestion) {
      out.push(suggestionActivity({
        id: `alert:${id}`, source: "alert", title, detail: summary,
        updatedAt: millis(data.updated_at) || created, userId,
        evidence: sanitizeEvidence(data.evidence), suggestion: { ...suggestion, why: toUserFacingError(suggestion.why) }, severe: data.severity === "warning",
      }));
      continue;
    }
    // Older alerts carry no evidence. Only a recent warning is surfaced, and it
    // says plainly that the details are in the conversation.
    if (data.severity !== "warning" || now - created > LEGACY_WARNING_WINDOW_MS) continue;
    const href = typeof data.chat_id === "string" && data.chat_id ? `/chat/${encodeURIComponent(data.chat_id)}` : null;
    const evidence: IslandEvidence[] = href
      ? [{ id: "conversation", kind: "message", label: "Maria’s message", href, source: "Rearvy chat" }]
      : [];
    out.push(suggestionActivity({
      id: `alert:${id}`, source: "alert", title, detail: summary,
      updatedAt: millis(data.updated_at) || created, userId, evidence, severe: true,
      suggestion: {
        key: `alert:${id}`,
        fingerprint: hash(id, clipText(data.summary, 400)),
        why: summary || title,
        observed: [],
        hypotheses: [],
        checked: [],
        nextStep: "Open the conversation to see the details.",
      },
    }));
  }
  return out;
}

export function insightCandidates(rows: Array<{ id: string; data: Doc }>, userId: string, now: number): Candidate[] {
  const out: Candidate[] = [];
  for (const { id, data } of rows) {
    if (data.user_id !== userId || data.is_dismissed === true) continue;
    if (data.severity !== "important" && data.severity !== "critical") continue;
    const generated = millis(data.generated_at);
    if (generated === 0 || now - generated > SUGGESTION_WINDOW_MS) continue;
    const title = clipText(data.title, 120);
    const summary = clipText(data.summary, 400);
    if (!title || !summary) continue;
    // Facts come straight from the stored snapshot of the numbers behind the insight.
    const snapshot = data.data_snapshot && typeof data.data_snapshot === "object" ? (data.data_snapshot as Doc) : {};
    const observed = Object.entries(snapshot)
      .filter(([, value]) => typeof value === "number" || typeof value === "string")
      .slice(0, 4)
      .map(([name, value]) => clipText(`${name.replace(/_/g, " ")}: ${String(value)}`, 160));
    out.push(suggestionActivity({
      id: `insight:${id}`, source: "insight", title, detail: summary, updatedAt: generated, userId, severe: data.severity === "critical",
      evidence: [{ id: "insights", kind: "record", label: "Insights", href: "/insights", source: "Connected business data" }],
      suggestion: {
        key: `insight:${id}`,
        fingerprint: hash(id, title, summary, observed.join("|")),
        why: summary,
        observed,
        hypotheses: [],
        checked: ["Connected business data"],
        nextStep: "Review the insight and decide whether to act on it.",
      },
    }));
  }
  return out;
}

function runActivities(rows: Array<{ id: string; data: Doc }>, userId: string, now: number): IslandActivity[] {
  const out: IslandActivity[] = [];
  for (const { id, data } of rows) {
    if (data.user_id !== userId) continue;
    const task = clipText(data.task, 120);
    if (!task) continue;
    const status = data.status;
    const updatedAt = millis(data.updated_at) || now;
    const evidence: IslandEvidence[] = [{ id: "run", kind: "record", label: "Run details", href: "/work/autonomous", source: "Rearvy Work" }];
    const base = {
      id: `work:${id}`, source: "work" as const, owner: { scope: "account", userId } as const, detail: task,
      updatedAt, staleAfterMs: SNAPSHOT_STALE_AFTER_MS, evidence,
      actions: [{ id: "review" as const, label: "Open run", primary: true }],
    };
    if (status === "awaiting_approval") {
      out.push({ ...base, kind: "approval", status: "waiting", title: "Your approval is needed" });
    } else if (status === "running") {
      const startedAt = millis(data.started_at);
      out.push({
        ...base, kind: "ai-work", status: "active", title: "Working on your request",
        // No percentage: a run reports a state, not how far along it is.
        ...(startedAt > 0 ? { clock: { elapsedMs: Math.max(0, now - startedAt), asOf: now, running: true } } : {}),
      });
    } else if (status === "failed" && now - (millis(data.finished_at) || updatedAt) <= FAILED_RUN_WINDOW_MS) {
      out.push({ ...base, kind: "ai-work", status: "failed", title: "A task failed", detail: clipText(data.error, 300) || task });
    }
  }
  return out;
}

export async function buildIslandSnapshot(deps: SnapshotDeps): Promise<IslandSnapshot> {
  const { db, userId, now } = deps;
  const warn = deps.warn ?? (() => undefined);
  const attempt = async <T,>(label: string, load: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await load();
    } catch (error) {
      warn(`Island snapshot: ${label} unavailable`, error);
      return fallback;
    }
  };

  const [alerts, insights, runs, events] = await Promise.all([
    attempt("alerts", () => recentDocs(db, COLLECTIONS.ASSISTANT_ALERTS, userId, "created_at", SNAPSHOT_READ_LIMIT), []),
    attempt("insights", () => recentDocs(db, COLLECTIONS.INSIGHTS, userId, "generated_at", SNAPSHOT_READ_LIMIT), []),
    attempt("runs", () => recentDocs(db, COLLECTIONS.WORK_AUTOMATION_RUNS, userId, "updated_at", SNAPSHOT_READ_LIMIT), []),
    deps.loadCalendarEvents
      ? attempt("calendar", () => deps.loadCalendarEvents!({ from: now, to: now + UPCOMING_WINDOW_MS }), [] as CalendarEventLite[])
      : Promise.resolve([] as CalendarEventLite[]),
  ]);

  const candidates = [...alertCandidates(alerts, userId, now), ...insightCandidates(insights, userId, now)];
  const dismissals = await attempt("dismissals", () => loadDismissals(db, userId, candidates.map((c) => c.key)), new Map());
  const suggestions = candidates
    .filter((candidate) => !isSuppressed(dismissals.get(candidate.key), candidate.fingerprint, now))
    .sort((a, b) => Number(b.activity.urgent === true) - Number(a.activity.urgent === true) || b.activity.updatedAt - a.activity.updatedAt)
    .slice(0, MAX_SUGGESTIONS)
    .map((candidate) => candidate.activity);

  const meetings: IslandActivity[] = events
    .filter((event) => event.startsAt >= now - 60_000 && event.startsAt - now <= UPCOMING_WINDOW_MS)
    .map((event) => ({
      id: `calendar:${event.id}`,
      kind: "reminder" as const,
      source: "calendar" as const,
      owner: { scope: "account", userId } as const,
      status: "active" as const,
      title: clipText(event.title, 120) || "Meeting",
      detail: "Calendar event",
      dueAt: event.startsAt,
      actions: [],
      updatedAt: now,
      staleAfterMs: SNAPSHOT_STALE_AFTER_MS,
      evidence: event.link ? [{ id: "event", kind: "link" as const, label: "Open in calendar", href: event.link, source: "Google Calendar" }] : [],
    }));

  return {
    userId,
    generatedAt: new Date(now).toISOString(),
    // `updatedAt` is when this server last confirmed the state, so the island can
    // tell when it has gone without a refresh. The records' own dates only ordered
    // the suggestions above.
    activities: [...suggestions, ...runActivities(runs, userId, now), ...meetings].map((activity) => ({ ...activity, updatedAt: now })),
  };
}
