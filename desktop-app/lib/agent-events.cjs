"use strict";

// "Claude finished the work", "ChatGPT is waiting for you": other AI tools tell Maria's notch when they finish
// or need the user. A tool (Claude Code through its hooks, a script, a wrapper around any other agent) sends one
// small message to this loopback-only listener; the notch shows it, and it goes away by itself.
//
// Safety: the listener binds to 127.0.0.1 only, requires a random token that is stored in a file only the
// current user can read, accepts tiny JSON bodies, and can do exactly one thing: show a short notice in the
// notch. It cannot start, stop or read anything.

const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MAX_BODY_BYTES = 4_096;
const STATES = ["working", "finished", "waiting", "failed"];
const FINISHED_TTL_MS = 45_000;
const WORKING_TTL_MS = 15 * 60_000;
const WAITING_TTL_MS = 30 * 60_000;
const FAILED_TTL_MS = 5 * 60_000;
const KNOWN_AGENTS = {
  claude: "Claude",
  "claude-code": "Claude Code",
  chatgpt: "ChatGPT",
  codex: "Codex",
  gemini: "Gemini",
  cursor: "Cursor",
  copilot: "Copilot",
};

function clip(value, max) {
  if (typeof value !== "string") return "";
  const text = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…` : text;
}

/** "claude" -> "Claude"; an unknown tool keeps its own (cleaned) name. Null when there is no usable name. */
function agentLabel(raw) {
  const name = clip(raw, 24);
  if (!name || !/^[\p{L}\p{N} ._+-]+$/u.test(name)) return null;
  return KNOWN_AGENTS[name.toLowerCase()] || name;
}

function agentKey(label) {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "agent";
}

/** Turns one message into the notch activity, or null when it is not a valid event. */
function buildAgentActivity(input) {
  if (!input || typeof input !== "object") return null;
  const label = agentLabel(input.agent);
  if (!label || !STATES.includes(input.state)) return null;
  const detail = clip(input.detail || input.title, 200) || null;
  const verb = {
    working: `${label} is working`,
    finished: `${label} finished the work`,
    waiting: `${label} is waiting for you`,
    failed: `${label} hit a problem`,
  }[input.state];
  const ttlMs = { working: WORKING_TTL_MS, finished: FINISHED_TTL_MS, waiting: WAITING_TTL_MS, failed: FAILED_TTL_MS }[input.state];
  return {
    activity: {
      id: `agent:${agentKey(label)}`,
      kind: "agent",
      source: "agent",
      status: input.state === "waiting" ? "waiting" : input.state === "failed" ? "failed" : "active",
      title: verb,
      detail,
      actions: [{ id: "dismiss", label: "Dismiss" }],
    },
    ttlMs,
  };
}

function connectionFilePath(home = os.homedir()) {
  return path.join(home, ".rearvy", "agent-events.json");
}

function createAgentEvents({ hub, log = console, home = os.homedir(), token = crypto.randomBytes(24).toString("hex") }) {
  let server = null;
  let filePath = null;

  function handle(request, response) {
    const reply = (status) => {
      request.resume();
      response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", Connection: "close" });
      response.end(JSON.stringify({ ok: status === 204 || status === 200 }));
    };
    if (request.method !== "POST" || request.url !== "/agent-event") return reply(404);
    // Only a local process that read the token file may post; a web page cannot know the token.
    const given = String(request.headers["x-rearvy-token"] || "");
    const expected = Buffer.from(token);
    const actual = Buffer.from(given);
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return reply(401);
    if (!String(request.headers["content-type"] || "").toLowerCase().startsWith("application/json")) return reply(415);
    let size = 0;
    const chunks = [];
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reply(413);
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (size > MAX_BODY_BYTES || response.writableEnded) return;
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return reply(400);
      }
      const built = buildAgentActivity(body);
      if (!built) return reply(422);
      const id = built.activity.id;
      hub.publish(built.activity, { ttlMs: built.ttlMs, actions: { dismiss: () => hub.clear(id) } });
      reply(204);
    });
  }

  async function start() {
    if (server) return;
    server = http.createServer(handle);
    server.on("clientError", (_error, socket) => socket.destroy());
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const { port } = server.address();
    filePath = connectionFilePath(home);
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify({ port, token }), { mode: 0o600 });
    } catch (error) {
      log.warn?.("[Rearvy] Could not write the agent events connection file:", error?.message || error);
    }
  }

  function stop() {
    if (server) server.close();
    server = null;
    if (filePath) {
      try { fs.rmSync(filePath, { force: true }); } catch { /* the file is only a convenience for local tools */ }
    }
    filePath = null;
  }

  return { start, stop, address: () => server?.address() || null };
}

module.exports = { FINISHED_TTL_MS, agentLabel, buildAgentActivity, connectionFilePath, createAgentEvents };
