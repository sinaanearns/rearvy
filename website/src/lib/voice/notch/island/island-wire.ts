import {
  MAX_ACTIVITIES,
  MAX_ACTIVITY_DETAIL,
  MAX_ACTIVITY_TITLE,
  clipText,
  sanitizeArtwork,
  normalizeProgress,
  type IslandAction,
  type IslandActionId,
  type IslandActivity,
  type IslandActivityKind,
  type IslandEvidence,
  type IslandSourceId,
  type IslandStatus,
  type IslandStep,
  type IslandSuggestion,
} from "./island-activity";

/**
 * Activities that cross a trust boundary (the cloud snapshot, events from the
 * Electron main process) are rebuilt field by field from whitelists. Nothing
 * outside the types below, no markup and no unexpected action, reaches the UI.
 */

const STATUSES: readonly IslandStatus[] = ["active", "waiting", "paused", "failed"];
const ACTION_IDS: readonly IslandActionId[] = [
  "stop", "pause", "resume", "stop-save", "open-notes", "start-notetaker", "not-now", "snooze", "complete",
  "review", "start", "later", "dismiss", "play-pause", "previous", "next", "install", "retry", "help", "never-here",
];
const EVIDENCE_KINDS: readonly IslandEvidence["kind"][] = ["email", "message", "document", "record", "link"];

export type WirePolicy = {
  kinds: readonly IslandActivityKind[];
  sources: readonly IslandSourceId[];
  /** Actions each kind may offer. */
  actions: Partial<Record<IslandActivityKind, readonly IslandActionId[]>>;
  owner: IslandActivity["owner"];
};

export const CLOUD_POLICY = (userId: string): WirePolicy => ({
  kinds: ["ai-work", "approval", "reminder", "suggestion"],
  sources: ["work", "calendar", "reminder", "alert", "insight"],
  actions: {
    "ai-work": ["review"],
    approval: ["review"],
    reminder: ["snooze", "complete"],
    suggestion: ["review", "start", "later", "dismiss"],
  },
  owner: { scope: "account", userId },
});

export const NATIVE_POLICY: WirePolicy = {
  kinds: ["media", "download", "device", "assist", "agent"],
  sources: ["media", "power", "update", "help", "agent"],
  actions: {
    media: ["play-pause", "previous", "next"],
    download: ["install"],
    device: [],
    assist: ["help", "not-now", "never-here"],
    agent: ["dismiss"],
  },
  owner: { scope: "device" },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** In-app paths and https links only; never javascript:, file: or protocol-relative URLs. */
export function safeHref(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const href = value.trim();
  if (href.length === 0 || href.length > 2000) return null;
  if (href.startsWith("/") && !href.startsWith("//") && !href.includes("\\")) return href;
  try {
    const url = new URL(href);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function sanitizeEvidence(raw: unknown): IslandEvidence[] {
  if (!Array.isArray(raw)) return [];
  const out: IslandEvidence[] = [];
  for (const item of raw.slice(0, 8)) {
    if (!isRecord(item)) continue;
    const id = clipText(item.id, 160);
    const label = clipText(item.label, 160);
    if (!id || !label) continue;
    out.push({
      id,
      label,
      kind: EVIDENCE_KINDS.includes(item.kind as IslandEvidence["kind"]) ? (item.kind as IslandEvidence["kind"]) : "record",
      href: safeHref(item.href),
      source: clipText(item.source, 80) || "Connected records",
    });
  }
  return out;
}

function sanitizeList(raw: unknown, max = 8, length = 240): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, max).map((item) => clipText(item, length)).filter(Boolean);
}

export function sanitizeSuggestion(raw: unknown): IslandSuggestion | undefined {
  if (!isRecord(raw)) return undefined;
  const key = clipText(raw.key, 160);
  const fingerprint = clipText(raw.fingerprint, 128);
  const why = clipText(raw.why, MAX_ACTIVITY_DETAIL);
  const nextStep = clipText(raw.nextStep, MAX_ACTIVITY_DETAIL);
  if (!key || !fingerprint || !why || !nextStep) return undefined;
  return {
    key,
    fingerprint,
    why,
    nextStep,
    observed: sanitizeList(raw.observed),
    hypotheses: sanitizeList(raw.hypotheses),
    checked: sanitizeList(raw.checked),
  };
}

function sanitizeSteps(raw: unknown): IslandStep[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const steps: IslandStep[] = [];
  for (const item of raw.slice(0, 12)) {
    if (!isRecord(item)) continue;
    const label = clipText(item.label, 140);
    if (!label) continue;
    steps.push({ label, state: item.state === "done" || item.state === "current" ? item.state : "pending" });
  }
  return steps.length > 0 ? steps : undefined;
}

function sanitizeActions(raw: unknown, allowed: readonly IslandActionId[]): IslandAction[] {
  if (!Array.isArray(raw)) return [];
  const out: IslandAction[] = [];
  for (const item of raw.slice(0, 6)) {
    if (!isRecord(item)) continue;
    const id = item.id as IslandActionId;
    if (!ACTION_IDS.includes(id) || !allowed.includes(id) || out.some((action) => action.id === id)) continue;
    const label = clipText(item.label, 32);
    if (!label) continue;
    out.push({ id, label, ...(item.primary === true ? { primary: true } : {}) });
  }
  return out;
}

/** Rebuilds one activity from untrusted input, or returns null when it is unusable. */
export function sanitizeActivity(raw: unknown, policy: WirePolicy, now: number): IslandActivity | null {
  if (!isRecord(raw)) return null;
  const kind = raw.kind as IslandActivityKind;
  const source = raw.source as IslandSourceId;
  if (!policy.kinds.includes(kind) || !policy.sources.includes(source)) return null;
  const rawId = clipText(raw.id, 160);
  const title = clipText(raw.title, MAX_ACTIVITY_TITLE);
  if (!rawId || !title) return null;
  const id = rawId.startsWith(`${source}:`) ? rawId : `${source}:${rawId}`;
  const status = STATUSES.includes(raw.status as IslandStatus) ? (raw.status as IslandStatus) : "active";
  const updatedAtRaw = finiteNumber(raw.updatedAt);
  // A source cannot claim to be fresher than the moment it was received.
  const updatedAt = updatedAtRaw === undefined ? now : Math.min(updatedAtRaw, now);
  const staleAfter = finiteNumber(raw.staleAfterMs);
  const dueAt = finiteNumber(raw.dueAt);
  const clockRaw = isRecord(raw.clock) ? raw.clock : null;
  const clockElapsed = clockRaw ? finiteNumber(clockRaw.elapsedMs) : undefined;
  const clockAsOf = clockRaw ? finiteNumber(clockRaw.asOf) : undefined;

  const activity: IslandActivity = {
    id,
    kind,
    source,
    owner: policy.owner,
    status,
    title,
    detail: clipText(raw.detail, MAX_ACTIVITY_DETAIL) || null,
    actions: sanitizeActions(raw.actions, policy.actions[kind] ?? []),
    updatedAt,
    evidence: sanitizeEvidence(raw.evidence),
  };
  const progress = normalizeProgress(raw.progress);
  if (progress) activity.progress = progress;
  const steps = sanitizeSteps(raw.steps);
  if (steps) activity.steps = steps;
  if (staleAfter !== undefined && staleAfter > 0) activity.staleAfterMs = staleAfter;
  if (dueAt !== undefined) activity.dueAt = dueAt;
  if (clockElapsed !== undefined && clockElapsed >= 0 && clockAsOf !== undefined && clockRaw) {
    activity.clock = { elapsedMs: clockElapsed, asOf: Math.min(clockAsOf, now), running: clockRaw.running === true };
  }
  const artwork = kind === "media" ? sanitizeArtwork(raw.artwork) : undefined;
  if (artwork) activity.artwork = artwork;
  const suggestion = kind === "suggestion" ? sanitizeSuggestion(raw.suggestion) : undefined;
  if (kind === "suggestion") {
    // A suggestion without its explanation and evidence is not shown.
    if (!suggestion) return null;
    activity.suggestion = suggestion;
    if (raw.urgent === true && policy.owner.scope === "account" && (source === "alert" || source === "insight")) {
      activity.urgent = true;
    }
  }
  return activity;
}

function sanitizeActivities(raw: unknown, policy: WirePolicy, now: number): IslandActivity[] {
  if (!Array.isArray(raw)) return [];
  const out: IslandActivity[] = [];
  for (const item of raw.slice(0, MAX_ACTIVITIES)) {
    const activity = sanitizeActivity(item, policy, now);
    if (activity && !out.some((existing) => existing.id === activity.id)) out.push(activity);
  }
  return out;
}

/** Events from the Electron main process: media, power and Rearvy downloads only. */
export function parseNativeActivities(payload: unknown, now: number): IslandActivity[] {
  return sanitizeActivities(payload, NATIVE_POLICY, now);
}

export type IslandSnapshotPayload = {
  userId?: unknown;
  generatedAt?: unknown;
  activities?: unknown;
};

/**
 * The cloud snapshot. It names the account it was built for; if that is not the
 * signed-in account (a late response after switching accounts) it is discarded.
 */
export function parseIslandSnapshot(
  payload: unknown,
  currentUserId: string | null,
  now: number
): { activities: IslandActivity[]; generatedAt: number } | null {
  if (!isRecord(payload) || !currentUserId || payload.userId !== currentUserId) return null;
  const generatedAt = finiteNumber(typeof payload.generatedAt === "string" ? Date.parse(payload.generatedAt) : payload.generatedAt);
  if (generatedAt === undefined) return null;
  return {
    generatedAt: Math.min(generatedAt, now),
    activities: sanitizeActivities(payload.activities, CLOUD_POLICY(currentUserId), now),
  };
}
