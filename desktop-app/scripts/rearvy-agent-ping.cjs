#!/usr/bin/env node
"use strict";

// Tells Maria's notch what an AI tool is doing: "Claude finished the work", "ChatGPT is waiting for you".
//
//   node rearvy-agent-ping.cjs <agent> <working|finished|waiting|failed> [detail]
//
// Claude Code can call it from its hooks (see docs/AGENT_EVENTS.md). It never fails loudly: if Rearvy is not
// running, it does nothing, so it can sit in a hook without ever getting in the way.

const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const [agent, state, ...rest] = process.argv.slice(2);
if (!agent || !state) process.exit(0);

let connection;
try {
  connection = JSON.parse(fs.readFileSync(path.join(os.homedir(), ".rearvy", "agent-events.json"), "utf8"));
} catch {
  process.exit(0);
}

const body = JSON.stringify({ agent, state, detail: rest.join(" ").slice(0, 200) });
const request = http.request(
  {
    host: "127.0.0.1",
    port: connection.port,
    path: "/agent-event",
    method: "POST",
    timeout: 2_000,
    headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), "x-rearvy-token": connection.token },
  },
  (response) => {
    response.resume();
    response.on("end", () => process.exit(0));
  },
);
request.on("error", () => process.exit(0));
request.on("timeout", () => { request.destroy(); process.exit(0); });
request.end(body);
