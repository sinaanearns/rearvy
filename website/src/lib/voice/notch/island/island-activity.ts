/**
 * The live activity island's data model. Every source (Maria's voice session,
 * dictation, the notetaker, reminders, computer tasks, approvals, desktop
 * media/power/downloads and cloud suggestions) is reduced to one
 * `IslandActivity`. The island then only has to pick the most important one and
 * draw it, so adding a source never touches the presentation.
 *
 * Everything here is pure so priority, pinning, staleness and the "no invented
 * progress" rule are covered by unit tests rather than by looking at the screen.
 */

export type IslandActivityKind =
  | "voice"
  | "dictation"
  | "ai-work"
  | "approval"
  | "meeting-notes"
  | "reminder"
  | "suggestion"
  | "media"
  | "download"
  | "device"
  | "assist"
  | "agent";

export type IslandSourceId =
  | "voice"
  | "dictation"
  | "meeting"
  | "computer-task"
  | "work"
  | "approval"
  | "reminder"
  | "calendar"
  | "alert"
  | "insight"
  | "media"
  | "power"
  | "update"
  | "help"
  | "agent";

/** `failed` and `waiting` need the user; `active` is simply in progress. */
export type IslandStatus = "active" | "waiting" | "paused" | "failed";

export type IslandActionId =
  | "stop"
  | "pause"
  | "resume"
  | "stop-save"
  | "open-notes"
  | "start-notetaker"
  | "start-copilot"
  | "not-now"
  | "snooze"
  | "complete"
  | "review"
  | "start"
  | "later"
  | "dismiss"
  | "play-pause"
  | "previous"
  | "next"
  | "install"
  | "retry"
  | "help"
  | "never-here";

export type IslandAction = {
  id: IslandActionId;
  label: string;
  /** The one action the expanded view emphasises. */
  primary?: boolean;
};

/** Present only when the underlying operation reports real progress. */
export type IslandProgress =
  | { kind: "steps"; current: number; total: number }
  | { kind: "percent"; percent: number };

export type IslandStep = { label: string; state: "done" | "current" | "pending" };

/** A record the user is allowed to open: a message, document or database record. */
export type IslandEvidence = {
  id: string;
  kind: "email" | "message" | "document" | "record" | "link";
  label: string;
  /** In-app path or https URL. Access is rechecked when it is opened. */
  href: string | null;
  /** Where this was looked, for "records checked". */
  source: string;
};

export type IslandSuggestion = {
  /** What Maria noticed and why it matters. */
  why: string;
  /** Things the checked records show. */
  observed: string[];
  /** Possible explanations. Never presented as fact. */
  hypotheses: string[];
  /** What was checked, so a missing record is not read as proof of anything. */
  checked: string[];
  nextStep: string;
  /** Stable key so a dismissal can be remembered. */
  key: string;
  /** Changes when the supporting evidence changes materially. */
  fingerprint: string;
};

export type IslandClock = {
  /** Milliseconds already elapsed at `asOf`. */
  elapsedMs: number;
  asOf: number;
  running: boolean;
};

export type IslandActivity = {
  /** Namespaced and stable: `${source}:${key}`. */
  id: string;
  kind: IslandActivityKind;
  source: IslandSourceId;
  /** Account-scoped activities are dropped when the signed-in user changes. */
  owner: { scope: "account"; userId: string } | { scope: "device" };
  status: IslandStatus;
  title: string;
  detail: string | null;
  progress?: IslandProgress;
  steps?: IslandStep[];
  clock?: IslandClock;
  /** UTC instant a reminder or meeting is due. */
  dueAt?: number;
  actions: IslandAction[];
  /** When the source last confirmed this state. */
  updatedAt: number;
  /** Past this age without an update the information is shown as out of date. */
  staleAfterMs?: number;
  evidence: IslandEvidence[];
  suggestion?: IslandSuggestion;
  /** Set by the account snapshot for an assistant warning or critical insight. */
  urgent?: true;
  /** Transcript and reply text for the voice kind. */
  transcript?: string | null;
  reply?: string | null;
  /** Cover art for the media kind, as a small `data:image/jpeg;base64,…` URL. */
  artwork?: string;
};

export const MAX_ACTIVITY_TITLE = 120;
export const MAX_ACTIVITY_DETAIL = 400;
export const MAX_ACTIVITIES = 24;
/** Cover art is shown at about 72 px, so a small JPEG is plenty; this bounds what a source may send. */
export const MAX_ARTWORK_CHARS = 80_000;

const ARTWORK_URL = /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/;

/** Returns the artwork only when it is a bounded base64 JPEG data URL; anything else is dropped. */
export function sanitizeArtwork(value: unknown): string | undefined {
  return typeof value === "string" && value.length <= MAX_ARTWORK_CHARS && ARTWORK_URL.test(value) ? value : undefined;
}

export function clipText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return cleaned.length > max ? `${cleaned.slice(0, Math.max(0, max - 1)).trimEnd()}…` : cleaned;
}

/**
 * Accepts progress only when it is real: finite, in range, with a positive
 * total. Anything else yields `undefined` so the island shows the current step
 * and elapsed time instead of an invented percentage.
 */
export function normalizeProgress(raw: unknown): IslandProgress | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const value = raw as Record<string, unknown>;
  if (value.kind === "steps") {
    const { current, total } = value;
    if (typeof current !== "number" || typeof total !== "number") return undefined;
    if (!Number.isInteger(current) || !Number.isInteger(total)) return undefined;
    if (total < 1 || total > 1000 || current < 0 || current > total) return undefined;
    return { kind: "steps", current, total };
  }
  if (value.kind === "percent") {
    const { percent } = value;
    if (typeof percent !== "number" || !Number.isFinite(percent) || percent < 0 || percent > 100) return undefined;
    return { kind: "percent", percent: Math.round(percent) };
  }
  return undefined;
}

export function formatProgress(progress: IslandProgress | undefined): string | null {
  if (!progress) return null;
  return progress.kind === "steps" ? `${progress.current} of ${progress.total} steps` : `${progress.percent}%`;
}

/** "00:18", or "1:02:09" past an hour. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${two(minutes)}:${two(seconds)}`;
}

export function elapsedMs(activity: IslandActivity, now: number): number | null {
  const clock = activity.clock;
  if (!clock) return null;
  return Math.max(0, clock.elapsedMs + (clock.running ? Math.max(0, now - clock.asOf) : 0));
}

/** "in 10 min", "in 1 h 5 min", "now", or "5 min ago". */
export function formatDue(dueAt: number, now: number): string {
  const diffMin = Math.round((dueAt - now) / 60_000);
  if (diffMin === 0) return "now";
  const abs = Math.abs(diffMin);
  const text = abs >= 60 ? `${Math.floor(abs / 60)} h${abs % 60 ? ` ${abs % 60} min` : ""}` : `${abs} min`;
  return diffMin > 0 ? `in ${text}` : `${text} ago`;
}

export function isStale(activity: IslandActivity, now: number): boolean {
  return activity.staleAfterMs !== undefined && now - activity.updatedAt > activity.staleAfterMs;
}

export function isUrgentMariaActivity(activity: IslandActivity, now: number): boolean {
  return activity.urgent === true && activity.kind === "suggestion" && activity.status === "waiting" &&
    activity.owner.scope === "account" && (activity.source === "alert" || activity.source === "insight") &&
    !isStale(activity, now);
}

/** True when something needs the user now, which can override a pinned choice. */
export function needsImmediateAttention(activity: IslandActivity, now: number): boolean {
  if (isUrgentMariaActivity(activity, now)) return true;
  if (activity.status === "failed") return true;
  if (activity.kind === "approval" && activity.status === "waiting") return true;
  if (activity.kind === "reminder" && activity.dueAt !== undefined && activity.dueAt <= now) return true;
  return false;
}

/**
 * Higher is more important. Order follows the product rules: actionable
 * failures, approvals, due reminders, the current voice interaction, recording,
 * AI work, desktop activities, then suggestions.
 */
export function islandPriority(activity: IslandActivity, now: number): number {
  if (activity.status === "failed") return 100;
  if (isUrgentMariaActivity(activity, now)) return 95;
  switch (activity.kind) {
    case "approval":
      return 90;
    case "reminder":
      return activity.dueAt !== undefined && activity.dueAt <= now ? 85 : 36;
    case "voice":
      return 80;
    case "dictation":
    case "meeting-notes":
      return 70;
    case "ai-work":
      return 60;
    case "agent":
      return 58;
    case "assist":
      return 55;
    case "device":
      return 52;
    case "download":
      return 50;
    case "media":
      return 45;
    case "suggestion":
      return 30;
  }
}

export type IslandSelection = {
  main: IslandActivity | null;
  /** Everything else, in priority order. */
  others: IslandActivity[];
  /** Total number of activities, for the “+N” badge (others.length). */
  badge: number;
};

export function sortActivities(activities: readonly IslandActivity[], now: number): IslandActivity[] {
  return [...activities].sort((a, b) => {
    const diff = islandPriority(b, now) - islandPriority(a, now);
    if (diff !== 0) return diff;
    if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Picks the main activity. A pinned one stays selected unless it disappeared or
 * a different activity needs the user right now while the pinned one does not.
 */
export function selectIslandActivity(
  activities: readonly IslandActivity[],
  pinnedId: string | null,
  now: number
): IslandSelection {
  const sorted = sortActivities(activities, now);
  if (sorted.length === 0) return { main: null, others: [], badge: 0 };
  const pinned = pinnedId ? sorted.find((activity) => activity.id === pinnedId) ?? null : null;
  const urgent = sorted.find((activity) => needsImmediateAttention(activity, now)) ?? null;
  const main = pinned && !(urgent && urgent.id !== pinned.id && !needsImmediateAttention(pinned, now))
    ? pinned
    : sorted[0];
  const others = sorted.filter((activity) => activity.id !== main.id);
  return { main, others, badge: others.length };
}

/** Removes everything that belongs to another account. Device activities stay. */
export function scopeActivitiesToAccount(
  activities: readonly IslandActivity[],
  userId: string | null
): IslandActivity[] {
  return activities.filter((activity) =>
    activity.owner.scope === "device" || (userId !== null && activity.owner.userId === userId)
  );
}

/** Drops duplicates (latest update wins) and enforces the list bound. */
export function mergeActivities(...lists: ReadonlyArray<readonly IslandActivity[]>): IslandActivity[] {
  const byId = new Map<string, IslandActivity>();
  for (const list of lists) {
    for (const activity of list) {
      const existing = byId.get(activity.id);
      if (!existing || activity.updatedAt >= existing.updatedAt) byId.set(activity.id, activity);
    }
  }
  return Array.from(byId.values()).slice(0, MAX_ACTIVITIES);
}
