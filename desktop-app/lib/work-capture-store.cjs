"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const { MAX_RAW_AGE_HOURS, rawEventsToDelete } = require("./work-capture-rules.cjs");

const MAX_EVENTS = 20_000;
const FILE_NAME = "events.jsonl";

/**
 * Local buffer for captured events, one JSON object per line under the app's
 * data folder. Events are already masked when they get here. Raw events are
 * temporary: they are deleted once distilled, and never kept past
 * MAX_RAW_AGE_HOURS even if distilling never happens.
 */
function createWorkCaptureStore({ directory, now = () => new Date(), fileSystem = fs }) {
  const filePath = path.join(directory, FILE_NAME);

  function readAll() {
    let raw = "";
    try {
      raw = fileSystem.readFileSync(filePath, "utf8");
    } catch {
      return [];
    }
    const events = [];
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        const event = JSON.parse(line);
        if (event && typeof event.id === "string") events.push(event);
      } catch {
        // A torn last line from a crash is dropped rather than failing the whole file.
      }
    }
    return events;
  }

  function writeAll(events) {
    fileSystem.mkdirSync(directory, { recursive: true });
    const temporary = `${filePath}.tmp`;
    fileSystem.writeFileSync(temporary, events.map((event) => JSON.stringify(event)).join("\n") + (events.length ? "\n" : ""), {
      mode: 0o600,
    });
    fileSystem.renameSync(temporary, filePath);
  }

  return {
    filePath,

    append(event) {
      fileSystem.mkdirSync(directory, { recursive: true });
      const stored = { id: crypto.randomUUID(), ...event };
      fileSystem.appendFileSync(filePath, `${JSON.stringify(stored)}\n`, { mode: 0o600 });
      return stored;
    },

    list() {
      return readAll();
    },

    /** The oldest events waiting to be uploaded, without removing them. */
    peek(limit = 200) {
      return readAll().slice(0, Math.max(0, Math.min(limit, 200)));
    },

    /** Removes events the server has taken (or permanently refused). Returns how many were removed. */
    remove(ids) {
      const doomed = new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : []);
      if (doomed.size === 0) return 0;
      const events = readAll();
      const kept = events.filter((event) => !doomed.has(event.id));
      const removed = events.length - kept.length;
      if (removed > 0) writeAll(kept);
      return removed;
    },

    /** Deletes raw events that were distilled or are too old, and enforces the size cap. Returns how many were removed. */
    prune({ distilledThrough = null } = {}) {
      const events = readAll();
      const doomed = new Set(rawEventsToDelete({ events, distilledThrough, now: now() }));
      let kept = events.filter((event) => !doomed.has(event.id));
      if (kept.length > MAX_EVENTS) kept = kept.slice(kept.length - MAX_EVENTS);
      const removed = events.length - kept.length;
      if (removed > 0) writeAll(kept);
      return removed;
    },

    /** Removes everything, for when the person is no longer captured or the business turns capture off. */
    clear() {
      try {
        fileSystem.rmSync(filePath, { force: true });
      } catch {
        // Nothing to remove.
      }
    },
  };
}

module.exports = { MAX_EVENTS, MAX_RAW_AGE_HOURS, createWorkCaptureStore };
