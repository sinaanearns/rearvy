"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const MAX_TURNS = 6_000;
const MAX_TRANSCRIPT_BYTES = 800_000;
const MAX_SUMMARY_BYTES = 64_000;
const ID_PATTERN = /^[a-f0-9]{32}$/;
const STATUSES = new Set(["recording", "processing", "stopped", "complete"]);

function text(value, max) {
  return typeof value === "string" ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").slice(0, max) : "";
}

function cleanTurns(value) {
  if (!Array.isArray(value) || value.length > MAX_TURNS) throw new Error("This transcript is too long to save.");
  const turns = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    if (!Number.isFinite(entry.order) || typeof entry.text !== "string") continue;
    turns.push({
      order: Math.trunc(entry.order),
      speaker: text(entry.speaker, 60) || "Speaker",
      text: text(entry.text, 4_000),
      startMs: Number.isFinite(entry.startMs) ? Math.max(0, Math.trunc(entry.startMs)) : 0,
    });
  }
  turns.sort((left, right) => left.order - right.order);
  if (Buffer.byteLength(JSON.stringify(turns), "utf8") > MAX_TRANSCRIPT_BYTES) {
    throw new Error("This transcript is too long to save.");
  }
  return turns;
}

function cleanList(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string").map((item) => text(item, 1_000)) : [];
}

function cleanSummary(value) {
  if (value === null) return null;
  if (!value || typeof value !== "object" || typeof value.overview !== "string") throw new Error("Notes are invalid.");
  const summary = {
    overview: text(value.overview, 4_000),
    keyPoints: cleanList(value.keyPoints),
    decisions: cleanList(value.decisions),
    actionItems: Array.isArray(value.actionItems)
      ? value.actionItems
          .filter((item) => item && typeof item.task === "string")
          .map((item) => ({ task: text(item.task, 1_000), owner: typeof item.owner === "string" ? text(item.owner, 120) : null }))
      : [],
    generatedAt: text(value.generatedAt, 40),
  };
  if (Buffer.byteLength(JSON.stringify(summary), "utf8") > MAX_SUMMARY_BYTES) throw new Error("Notes are too long.");
  return summary;
}

/**
 * Meeting notes kept only on this device: one JSON file per meeting in the
 * app's user-data folder. Nothing here touches the network. Each note is tagged
 * with the signed-in user's id so a shared computer shows each person their own.
 */
function createMeetingStore(directory) {
  function fileFor(id) {
    if (typeof id !== "string" || !ID_PATTERN.test(id)) throw new Error("Invalid meeting id.");
    return path.join(directory, `${id}.json`);
  }

  function read(id) {
    const file = fileFor(id);
    try {
      const record = JSON.parse(fs.readFileSync(file, "utf8"));
      return record && typeof record === "object" ? record : null;
    } catch {
      return null;
    }
  }

  function write(record) {
    fs.mkdirSync(directory, { recursive: true });
    const target = fileFor(record.id);
    const temp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(record), "utf8");
    fs.renameSync(temp, target);
  }

  function owned(id, userId) {
    const record = read(id);
    return record && record.userId === userId ? record : null;
  }

  function requireUser(userId) {
    if (typeof userId !== "string" || !userId || userId.length > 200) throw new Error("Sign in to use meeting notes.");
    return userId;
  }

  return {
    create(userId, { title, sourceApp } = {}) {
      requireUser(userId);
      const record = {
        id: crypto.randomBytes(16).toString("hex"),
        userId,
        title: text(title, 160).trim() || "Meeting",
        sourceApp: text(sourceApp, 80).trim() || null,
        status: "recording",
        startedAt: new Date().toISOString(),
        endedAt: null,
        turns: [],
        summary: null,
      };
      write(record);
      return record;
    },

    get(userId, id) {
      requireUser(userId);
      return owned(id, userId);
    },

    list(userId, limit = 100) {
      requireUser(userId);
      let names = [];
      try {
        names = fs.readdirSync(directory).filter((name) => /^[a-f0-9]{32}\.json$/.test(name));
      } catch {
        return [];
      }
      return names
        .map((name) => read(name.slice(0, -5)))
        .filter((record) => record && record.userId === userId)
        .sort((left, right) => String(right.startedAt).localeCompare(String(left.startedAt)))
        .slice(0, limit)
        .map(({ turns, ...rest }) => ({ ...rest, turnCount: Array.isArray(turns) ? turns.length : 0 }));
    },

    update(userId, id, patch = {}) {
      requireUser(userId);
      const record = owned(id, userId);
      if (!record) throw new Error("Meeting not found.");
      if (patch.title !== undefined) record.title = text(patch.title, 160).trim() || record.title;
      if (patch.turns !== undefined) record.turns = cleanTurns(patch.turns);
      if (patch.summary !== undefined) record.summary = cleanSummary(patch.summary);
      if (patch.status !== undefined) {
        if (!STATUSES.has(patch.status)) throw new Error("Status is invalid.");
        record.status = patch.status;
        if (patch.status !== "recording") record.endedAt = new Date().toISOString();
      }
      write(record);
      return record;
    },

    remove(userId, id) {
      requireUser(userId);
      if (!owned(id, userId)) return false;
      fs.rmSync(fileFor(id), { force: true });
      return true;
    },
  };
}

module.exports = { createMeetingStore };
