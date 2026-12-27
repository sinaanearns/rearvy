"use strict";

/**
 * The desktop side of the live activity island. Native sources (media, power,
 * Rearvy's own downloads) publish activities here; the hub validates each one,
 * keeps the current set, forwards it to the dock, and routes the dock's action
 * clicks back to the source that owns the activity.
 *
 * The dock renderer validates everything again, so a compromised source cannot
 * make the notch show anything outside these kinds, sources and actions.
 */

const KINDS = Object.freeze({
  media: { sources: ["media"], actions: ["play-pause", "previous", "next"] },
  download: { sources: ["update"], actions: ["install"] },
  device: { sources: ["power"], actions: [] },
  // "Need a hand?": offered by help mode after a stall in an app the user chose.
  assist: { sources: ["help"], actions: ["help", "not-now", "never-here"] },
  // "Claude finished the work": another AI tool reported through the local agent events listener.
  agent: { sources: ["agent"], actions: ["dismiss"] },
});
const STATUSES = ["active", "waiting", "paused", "failed"];
const MAX_ACTIVITIES = 8;
const MAX_TITLE = 120;
const MAX_DETAIL = 400;
const EMIT_INTERVAL_MS = 250;
/** Cover art is a small JPEG shown at about 72 px; this bounds what a source may send. */
const MAX_ARTWORK_CHARS = 80_000;
const ARTWORK_URL = /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/;

function normalizeArtwork(value) {
  return typeof value === "string" && value.length <= MAX_ARTWORK_CHARS && ARTWORK_URL.test(value) ? value : undefined;
}

function clip(value, max) {
  if (typeof value !== "string") return "";
  const text = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…` : text;
}

/** Returns a clean activity, or null when the input is not a supported native activity. */
function normalizeActivity(input, now = Date.now()) {
  if (!input || typeof input !== "object") return null;
  const spec = KINDS[input.kind];
  if (!spec || !spec.sources.includes(input.source)) return null;
  const id = clip(input.id, 100);
  const title = clip(input.title, MAX_TITLE);
  if (!id || !title || !id.startsWith(`${input.source}:`)) return null;
  const activity = {
    id,
    kind: input.kind,
    source: input.source,
    status: STATUSES.includes(input.status) ? input.status : "active",
    title,
    detail: clip(input.detail, MAX_DETAIL) || null,
    actions: [],
    updatedAt: Number.isFinite(input.updatedAt) ? Math.min(input.updatedAt, now) : now,
  };
  const artwork = input.kind === "media" ? normalizeArtwork(input.artwork) : undefined;
  if (artwork) activity.artwork = artwork;
  const percent = input.progress?.kind === "percent" ? input.progress.percent : undefined;
  // Only a real, in-range number is reported as progress.
  if (typeof percent === "number" && Number.isFinite(percent) && percent >= 0 && percent <= 100) {
    activity.progress = { kind: "percent", percent: Math.round(percent) };
  }
  if (Array.isArray(input.actions)) {
    for (const action of input.actions.slice(0, 4)) {
      const actionId = action?.id;
      const label = clip(action?.label, 32);
      if (!spec.actions.includes(actionId) || !label || activity.actions.some((item) => item.id === actionId)) continue;
      activity.actions.push({ id: actionId, label, ...(action.primary === true ? { primary: true } : {}) });
    }
  }
  return activity;
}

const APP_PATHS = [
  /^\/chat\/[A-Za-z0-9_-]{1,128}$/,
  /^\/projects\/[A-Za-z0-9_-]{1,128}\/chat\/[A-Za-z0-9_-]{1,128}$/,
  /^\/work\/(autonomous|tasks|runs)$/,
  /^\/insights$/,
];

/** The only in-app destinations the notch may ask the main window to open. */
function isIslandAppPath(value) {
  return typeof value === "string" && value.length <= 300 && APP_PATHS.some((pattern) => pattern.test(value));
}

function createIslandHub({
  send,
  now = () => Date.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  log = console,
} = {}) {
  const activities = new Map();
  const handlers = new Map();
  const expiries = new Map();
  let timer = null;
  let dirty = false;

  const snapshot = () => Array.from(activities.values());

  function flush() {
    timer = null;
    if (!dirty) return;
    dirty = false;
    try {
      send("desktop:island:activities", snapshot());
    } catch (error) {
      log.warn?.("[Rearvy] Could not update the island:", error?.message || error);
    }
  }

  function schedule() {
    dirty = true;
    // Progress events can arrive many times a second; the notch gets at most four updates a second.
    if (timer === null) timer = setTimer(flush, EMIT_INTERVAL_MS);
  }

  function remove(id) {
    const timeout = expiries.get(id);
    if (timeout) clearTimer(timeout);
    expiries.delete(id);
    if (activities.delete(id)) {
      handlers.delete(id);
      schedule();
    }
  }

  return {
    snapshot,
    /**
     * Publishes or updates an activity. `actions` maps action ids to handlers;
     * `ttlMs` makes a notice expire on its own.
     */
    publish(input, { actions = {}, ttlMs } = {}) {
      const activity = normalizeActivity(input, now());
      if (!activity) {
        log.warn?.("[Rearvy] Ignored an unsupported island activity.");
        return false;
      }
      if (!activities.has(activity.id) && activities.size >= MAX_ACTIVITIES) return false;
      activities.set(activity.id, activity);
      handlers.set(activity.id, actions);
      const previous = expiries.get(activity.id);
      if (previous) clearTimer(previous);
      expiries.delete(activity.id);
      if (Number.isFinite(ttlMs) && ttlMs > 0) {
        const timeout = setTimer(() => remove(activity.id), ttlMs);
        timeout?.unref?.();
        expiries.set(activity.id, timeout);
      }
      schedule();
      return true;
    },
    clear: remove,
    /** Removes every activity a source owns, for example when the user turns it off. */
    clearSource(source) {
      for (const [id, activity] of Array.from(activities)) if (activity.source === source) remove(id);
    },
    /** Re-sends the full set, for a dock that just (re)loaded. */
    resend() {
      dirty = true;
      if (timer !== null) clearTimer(timer);
      flush();
    },
    /** Runs one action the activity itself offers. Anything else is refused. */
    async handleAction(activityId, actionId) {
      const activity = activities.get(activityId);
      if (!activity || !activity.actions.some((action) => action.id === actionId)) {
        return { ok: false, reason: "unsupported" };
      }
      const handler = handlers.get(activityId)?.[actionId];
      if (typeof handler !== "function") return { ok: false, reason: "unsupported" };
      try {
        await handler();
        return { ok: true };
      } catch (error) {
        log.warn?.("[Rearvy] Island action failed:", error?.message || error);
        return { ok: false, reason: "failed" };
      }
    },
    dispose() {
      if (timer !== null) clearTimer(timer);
      for (const timeout of expiries.values()) clearTimer(timeout);
      expiries.clear();
      activities.clear();
      handlers.clear();
      timer = null;
    },
  };
}

module.exports = { createIslandHub, normalizeActivity, normalizeArtwork, MAX_ARTWORK_CHARS, isIslandAppPath, MAX_ACTIVITIES };
