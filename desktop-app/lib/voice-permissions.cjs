"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const PERMISSIONS = ["microphone", "textInsertion", "screenContext", "wakeListening", "notifications", "mediaPlayback", "powerStatus"];
const VERSION = 1;
/**
 * Read-only, on-device status for the notch (what is playing, battery level).
 * Nothing is recorded, stored or sent, so these start on and the user can turn
 * them off in Rearvy setup. Every other permission starts off.
 */
const DEFAULT_ON = ["mediaPlayback", "powerStatus"];

function defaultVoicePermissions() {
  return {
    version: VERSION,
    completed: false,
    grants: Object.fromEntries(PERMISSIONS.map((key) => [key, DEFAULT_ON.includes(key)])),
    // Grants the user changed themselves. A default-on grant is only trusted as "off" when listed here.
    chosen: [],
    preferences: { displayName: "", microphoneDeviceId: "", ambience: true, spokenWelcome: true },
    updatedAt: null,
  };
}

function normalizePreferences(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Invalid voice preferences.");
  const result = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === "displayName" || key === "microphoneDeviceId") {
      const max = key === "displayName" ? 80 : 256;
      if (typeof value !== "string" || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
        throw new TypeError("Invalid voice preference value.");
      }
      result[key] = value.trim();
    } else if ((key === "ambience" || key === "spokenWelcome") && typeof value === "boolean") {
      result[key] = value;
    } else {
      throw new TypeError("Unknown voice preference.");
    }
  }
  return result;
}

function normalizeSavedState(input) {
  const result = defaultVoicePermissions();
  if (!input || input.version !== VERSION) return result;
  const chosen = Array.isArray(input.chosen) ? input.chosen.filter((key) => PERMISSIONS.includes(key)) : [];
  result.chosen = [...new Set(chosen)];
  for (const key of PERMISSIONS) {
    // A saved "off" for a default-on grant counts only if the user made that choice; older files
    // stored the unset default, which would otherwise keep the notch blind for everyone who updated.
    result.grants[key] = DEFAULT_ON.includes(key) && !result.chosen.includes(key) ? true : input.grants?.[key] === true;
  }
  // Retain the saved field for older clients, but idle wake detection is retired.
  result.grants.wakeListening = false;
  result.completed = input.completed === true;
  try { result.preferences = { ...result.preferences, ...normalizePreferences(input.preferences) }; } catch { /* Keep safe defaults. */ }
  result.updatedAt = typeof input.updatedAt === "string" && Number.isFinite(Date.parse(input.updatedAt)) ? input.updatedAt : null;
  return result;
}

/** Device consent is owned by the main process, independent of Chromium's OS grants. */
function createVoicePermissionStore({ filePath, fileSystem = fs, now = () => new Date().toISOString() }) {
  let state = defaultVoicePermissions();
  let queue = Promise.resolve();
  const snapshot = () => structuredClone(state);
  const ready = fileSystem.readFile(filePath, "utf8").then((raw) => {
    state = normalizeSavedState(JSON.parse(raw));
  }).catch((error) => {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  });

  function mutate(transform) {
    const operation = queue.then(async () => {
      await ready;
      const next = transform(snapshot());
      next.updatedAt = now();
      await fileSystem.mkdir(path.dirname(filePath), { recursive: true });
      const temporary = `${filePath}.${randomUUID()}.tmp`;
      try {
        await fileSystem.writeFile(temporary, JSON.stringify(next), { encoding: "utf8", mode: 0o600 });
        await fileSystem.rename(temporary, filePath);
      } finally {
        await fileSystem.unlink(temporary).catch(() => undefined);
      }
      // A failed write never grants access just in memory.
      state = next;
      return snapshot();
    });
    queue = operation.catch(() => undefined);
    return operation;
  }

  return {
    ready,
    snapshot,
    allows: (permission) => PERMISSIONS.includes(permission) && state.grants[permission] === true,
    setPermission(permission, enabled) {
      if (!PERMISSIONS.includes(permission) || typeof enabled !== "boolean") throw new TypeError("Invalid voice permission.");
      return mutate((next) => {
        if (permission === "wakeListening" && enabled) throw new Error("Wake phrase detection is disabled. Click Ask Maria to start voice chat.");
        next.grants[permission] = enabled;
        if (!next.chosen.includes(permission)) next.chosen.push(permission);
        if (permission === "microphone" && !enabled) next.grants.wakeListening = false;
        return next;
      });
    },
    setPreferences(input) {
      const preferences = normalizePreferences(input);
      return mutate((next) => ({ ...next, preferences: { ...next.preferences, ...preferences } }));
    },
    complete: () => mutate((next) => ({ ...next, completed: true })),
  };
}

function desktopSetupLaunchUrl(appUrl, state) {
  const url = new URL(appUrl);
  if (!state.completed && ["/", "/login", "/signup", "/chat", "/chat/new"].includes(url.pathname)) {
    const redirect = `${url.pathname}${url.search}`;
    url.pathname = "/desktop-setup";
    url.search = new URLSearchParams({ redirect: redirect.startsWith("/chat") ? redirect : "/chat/new" }).toString();
    url.hash = "";
  }
  return url.toString();
}

module.exports = { PERMISSIONS, DEFAULT_ON, createVoicePermissionStore, defaultVoicePermissions, desktopSetupLaunchUrl, normalizeSavedState };
