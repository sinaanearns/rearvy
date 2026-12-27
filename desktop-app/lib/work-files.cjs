"use strict";

const fs = require("node:fs");
const path = require("node:path");

const { evaluateCapture, sanitizeFilePath } = require("./work-capture-rules.cjs");

const MAX_FOLDERS = 10;
/** The same file is recorded at most once in this window, however often it is saved. */
const DEDUPE_WINDOW_MS = 60_000;
/** A runaway process writing files must not flood the buffer. */
const MAX_EVENTS_PER_MINUTE = 60;
/** File activity is checked against the person's excluded apps under this pseudo app name. */
const FILE_ACTIVITY_APP = "file activity";

/** Folders that are never watched, whatever the person picks: they are system or tooling noise, or hold secrets. */
const IGNORED_SEGMENTS = new Set([
  "node_modules",
  ".git",
  ".svn",
  ".hg",
  ".cache",
  "appdata",
  "$recycle.bin",
  "system volume information",
  "windows",
  "program files",
  "program files (x86)",
  ".ssh",
  ".aws",
  ".gnupg",
]);
const IGNORED_FILE = /(^~\$)|(\.(tmp|temp|swp|swo|part|crdownload|lnk)$)|(^\.)|(~$)/i;

/** True for a path under a folder that is never watched, or a temporary or hidden file. */
function isIgnoredPath(fullPath) {
  const segments = String(fullPath).replace(/\\/g, "/").split("/").filter(Boolean);
  if (segments.some((segment) => IGNORED_SEGMENTS.has(segment.toLowerCase()))) return true;
  return IGNORED_FILE.test(segments[segments.length - 1] || "");
}

/**
 * Validates the folders a person chose. A drive root, a system folder, or a
 * folder that does not exist is dropped, so "watch everything" is impossible.
 */
function cleanFolders(value, { exists = (folder) => fs.existsSync(folder) && fs.statSync(folder).isDirectory() } = {}) {
  if (!Array.isArray(value)) return [];
  const folders = [];
  for (const entry of value) {
    if (typeof entry !== "string" || entry.length === 0 || entry.length > 260) continue;
    const folder = path.resolve(entry);
    const root = path.parse(folder).root;
    if (folder === root) continue; // a whole drive
    if (isIgnoredPath(folder)) continue;
    if (!exists(folder)) continue;
    if (!folders.includes(folder)) folders.push(folder);
    if (folders.length >= MAX_FOLDERS) break;
  }
  return folders;
}

/**
 * Records which files a person works on, in folders they chose.
 *
 * Nothing is watched until a folder is chosen and capture is allowed (the same
 * consent rules as the app timeline). Only the masked, profile-relative path
 * and time are stored: never file contents. Private-looking files are skipped
 * entirely, and the same file is recorded at most once a minute.
 */
function createWorkFileWatcher({ store, watch = fs.watch, now = () => new Date(), log } = {}) {
  let settings = null; // { business, person }
  let folders = [];
  const watchers = new Map(); // folder -> watcher
  const lastSeen = new Map(); // sanitized path -> time
  let windowStart = 0;
  let windowCount = 0;

  function allowed() {
    if (!settings) return false;
    return evaluateCapture({ business: settings.business, person: settings.person, appName: FILE_ACTIVITY_APP, now: now() }).capture;
  }

  function record(folder, fileName) {
    if (!fileName || !allowed()) return;
    const fullPath = path.join(folder, String(fileName));
    if (isIgnoredPath(fullPath)) return;
    const clean = sanitizeFilePath(fullPath);
    if (clean === "[private file]" || clean === "") return;

    const time = now().getTime();
    if (time - windowStart >= 60_000) {
      windowStart = time;
      windowCount = 0;
    }
    if (windowCount >= MAX_EVENTS_PER_MINUTE) return;

    const previous = lastSeen.get(clean);
    if (previous !== undefined && time - previous < DEDUPE_WINDOW_MS) return;
    lastSeen.set(clean, time);
    if (lastSeen.size > 2_000) lastSeen.clear();
    windowCount += 1;

    try {
      store.append({ kind: "file_activity", path: clean, capturedAt: new Date(time).toISOString() });
    } catch (error) {
      log?.warn?.("work file watcher could not save an event", error);
    }
  }

  function closeAll() {
    for (const watcher of watchers.values()) {
      try {
        watcher.close();
      } catch {
        // Already closed.
      }
    }
    watchers.clear();
  }

  /** Opens watchers for the chosen folders only while capture could apply; closes them otherwise. */
  function sync() {
    const shouldWatch = Boolean(settings && settings.business.enabled) && folders.length > 0;
    if (!shouldWatch) {
      closeAll();
      return;
    }
    for (const [folder, watcher] of [...watchers]) {
      if (!folders.includes(folder)) {
        try {
          watcher.close();
        } catch {
          // Already closed.
        }
        watchers.delete(folder);
      }
    }
    for (const folder of folders) {
      if (watchers.has(folder)) continue;
      try {
        const watcher = watch(folder, { recursive: true }, (_event, fileName) => record(folder, fileName));
        watcher.on?.("error", (error) => log?.warn?.("work file watcher error", error));
        watchers.set(folder, watcher);
      } catch (error) {
        log?.warn?.("work file watcher could not watch a folder", error);
      }
    }
  }

  return {
    setSettings(next) {
      settings = next && next.business && next.person ? next : null;
      sync();
    },
    /** Replaces the chosen folders. Returns the folders actually accepted. */
    setFolders(next, options) {
      folders = cleanFolders(next, options);
      sync();
      return [...folders];
    },
    getFolders() {
      return [...folders];
    },
    stop() {
      closeAll();
    },
    status() {
      return { watching: watchers.size, folders: folders.length };
    },
  };
}

module.exports = { MAX_EVENTS_PER_MINUTE, MAX_FOLDERS, cleanFolders, createWorkFileWatcher, isIgnoredPath };
