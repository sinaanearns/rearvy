"use strict";

// "Help when I'm stuck" (modelled on Flippy's help mode). Opt-in, per app, and
// local: it counts how many keys and clicks happen (never which ones), reads
// only the NAME of the foreground app, and never looks at the screen. When the
// user was busy in a watched app and then stops for a while, it offers help in
// the notch. The screen is read only if the user then presses Help.

const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

/** Silence after activity that counts as "stalled". */
const STALL_MS = 25_000;
/** Longer silence means the user walked away, so nothing is offered. */
const AWAY_MS = 180_000;
/** Activity must have been steady shortly before the stall. */
const BUSY_WINDOW_MS = 45_000;
const BUSY_INPUTS = 20;
const BASE_COOLDOWN_MS = 10 * 60_000;
const MAX_COOLDOWN_MS = 60 * 60_000;
const MAX_STAMPS = 400;
const MAX_APPS = 10;

/** "Blender.exe", "blender" and "Blender" are the same app; "FL Studio" matches "flstudio". */
function normalizeApp(name) {
  return String(name ?? "").toLowerCase().replace(/\.exe$/, "").replace(/[^a-z0-9]/g, "");
}

function cleanLabel(name) {
  const label = String(name ?? "").replace(/\.exe$/i, "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return label.slice(0, 40) || "this app";
}

function sameApp(a, b) {
  const left = normalizeApp(a);
  const right = normalizeApp(b);
  return Boolean(left && right && (left === right || (left.length >= 6 && right.includes(left)) || (right.length >= 6 && left.includes(right))));
}

/** The apps the user chose to be helped in. Stored on this device only. */
function createHelpStore({ filePath, fileSystem = fs }) {
  let state = { enabled: false, apps: [] };
  let queue = Promise.resolve();
  const ready = fileSystem.readFile(filePath, "utf8").then((raw) => {
    const saved = JSON.parse(raw);
    state = {
      enabled: saved?.enabled === true,
      apps: Array.isArray(saved?.apps)
        ? saved.apps.filter((app) => typeof app === "string" && normalizeApp(app)).map(cleanLabel).slice(0, MAX_APPS)
        : [],
    };
  }).catch(() => undefined);

  function persist(next) {
    const operation = queue.then(async () => {
      await ready;
      await fileSystem.mkdir(path.dirname(filePath), { recursive: true });
      const temporary = `${filePath}.${randomUUID()}.tmp`;
      try {
        await fileSystem.writeFile(temporary, JSON.stringify(next), { encoding: "utf8", mode: 0o600 });
        await fileSystem.rename(temporary, filePath);
      } finally {
        await fileSystem.unlink(temporary).catch(() => undefined);
      }
      // A failed write never turns the mode on just in memory.
      state = next;
      return snapshot();
    });
    queue = operation.catch(() => undefined);
    return operation;
  }

  const snapshot = () => ({ enabled: state.enabled, apps: [...state.apps] });

  return {
    ready,
    get: snapshot,
    watches: (app) => state.enabled && state.apps.some((entry) => sameApp(entry, app)),
    async watch(app) {
      await ready;
      const label = cleanLabel(app);
      if (!normalizeApp(label)) throw new Error("An app name is required.");
      const apps = state.apps.some((entry) => sameApp(entry, label)) ? state.apps : [...state.apps, label].slice(-MAX_APPS);
      return persist({ enabled: true, apps });
    },
    async unwatch(app) {
      await ready;
      const apps = state.apps.filter((entry) => !sameApp(entry, app));
      return persist({ enabled: apps.length > 0, apps });
    },
    async disableAll() {
      await ready;
      return persist({ enabled: false, apps: [] });
    },
  };
}

/** Decides when to offer help. Pure apart from the injected clock. */
function createHelpWatcher({ store, now = Date.now, isBlocked = () => false, onNudge }) {
  let current = null;
  let stamps = [];
  let lastInputAt = 0;
  let nudgedFor = 0;
  const declines = new Map();
  const lastNudge = new Map();

  const watching = () => Boolean(current && store.watches(current.label));

  return {
    /** A key or click happened. Only its time is kept, and only inside a watched app. */
    onInput() {
      if (!watching()) return;
      const t = now();
      stamps.push(t);
      if (stamps.length > MAX_STAMPS) stamps = stamps.slice(-MAX_STAMPS);
      lastInputAt = t;
    },
    onForeground({ app }) {
      const key = normalizeApp(app);
      if (!key) {
        current = null;
        return;
      }
      if (current?.key === key) return;
      current = { key, label: cleanLabel(app), since: now() };
      stamps = [];
      lastInputAt = 0;
      nudgedFor = 0;
    },
    /** Called every few seconds. Returns the app name when a nudge was sent. */
    tick() {
      if (!watching() || isBlocked()) return null;
      if (!lastInputAt || lastInputAt === nudgedFor) return null;
      const t = now();
      const idle = t - lastInputAt;
      if (idle < STALL_MS || idle > AWAY_MS) return null;
      const busy = stamps.filter((stamp) => stamp >= lastInputAt - BUSY_WINDOW_MS && stamp <= lastInputAt).length;
      if (busy < BUSY_INPUTS) return null;
      const cooldown = Math.min(MAX_COOLDOWN_MS, BASE_COOLDOWN_MS * 2 ** (declines.get(current.key) ?? 0));
      if (t - (lastNudge.get(current.key) ?? -Infinity) < cooldown) return null;
      nudgedFor = lastInputAt;
      lastNudge.set(current.key, t);
      onNudge({ app: current.label });
      return current.label;
    },
    /** "Not now": the next offer in this app waits twice as long. */
    declined(app) {
      const key = normalizeApp(app);
      declines.set(key, Math.min(4, (declines.get(key) ?? 0) + 1));
    },
    accepted(app) {
      declines.delete(normalizeApp(app));
    },
    currentApp: () => current?.label ?? null,
    reset() {
      current = null;
      stamps = [];
      lastInputAt = 0;
      nudgedFor = 0;
    },
  };
}

module.exports = {
  AWAY_MS,
  BASE_COOLDOWN_MS,
  BUSY_INPUTS,
  MAX_APPS,
  STALL_MS,
  cleanLabel,
  createHelpStore,
  createHelpWatcher,
  normalizeApp,
  sameApp,
};
