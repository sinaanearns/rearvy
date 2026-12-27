"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { agentLabel, buildAgentActivity, createAgentEvents, connectionFilePath } = require("./agent-events.cjs");
const { normalizeActivity } = require("./island-hub.cjs");

test("events become clear notices the island accepts", () => {
  const finished = buildAgentActivity({ agent: "claude", state: "finished", detail: "Refactor done" });
  assert.equal(finished.activity.title, "Claude finished the work");
  assert.equal(finished.activity.id, "agent:claude");
  assert.ok(normalizeActivity(finished.activity), "the hub accepts it");
  assert.equal(buildAgentActivity({ agent: "ChatGPT", state: "waiting" }).activity.title, "ChatGPT is waiting for you");
  assert.equal(buildAgentActivity({ agent: "ChatGPT", state: "waiting" }).activity.status, "waiting");
  assert.equal(buildAgentActivity({ agent: "Cursor", state: "failed" }).activity.status, "failed");
  assert.equal(buildAgentActivity({ agent: "claude", state: "exploded" }), null);
  assert.equal(buildAgentActivity({ agent: "<script>", state: "finished" }), null);
  assert.equal(buildAgentActivity({ state: "finished" }), null);
  assert.equal(agentLabel("my-bot"), "my-bot");
});

function post(port, token, body, headers = {}) {
  return new Promise((resolve) => {
    const data = typeof body === "string" ? body : JSON.stringify(body);
    const req = http.request(
      { host: "127.0.0.1", port, path: "/agent-event", method: "POST", agent: false, headers: { "Content-Type": "application/json", "x-rearvy-token": token, ...headers } },
      (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); },
    );
    req.on("error", () => resolve(0));
    req.end(data);
  });
}

test("the listener needs the token, accepts valid events and rejects the rest", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "rearvy-agent-"));
  const published = [];
  const cleared = [];
  const hub = { publish: (activity, options) => { published.push({ activity, options }); return true; }, clear: (id) => cleared.push(id) };
  const events = createAgentEvents({ hub, home, token: "t".repeat(48), log: { warn() {} } });
  await events.start();
  try {
    const { port } = events.address();
    assert.equal(address(events).address, "127.0.0.1", "loopback only");
    const file = JSON.parse(fs.readFileSync(connectionFilePath(home), "utf8"));
    assert.equal(file.port, port);
    assert.equal(await post(port, "wrong", { agent: "claude", state: "finished" }), 401);
    assert.equal(await post(port, file.token, { agent: "claude", state: "finished" }), 204);
    assert.equal(published.length, 1);
    assert.equal(published[0].activity.title, "Claude finished the work");
    published[0].options.actions.dismiss();
    assert.deepEqual(cleared, ["agent:claude"]);
    assert.equal(await post(port, file.token, { agent: "claude", state: "nope" }), 422);
    assert.equal(await post(port, file.token, "{not json"), 400);
    assert.equal(await post(port, file.token, { agent: "claude", state: "finished", detail: "x".repeat(10_000) }), 413);
    assert.equal(await post(port, file.token, "{}", { "Content-Type": "text/plain" }), 415);
  } finally {
    events.stop();
  }
  assert.equal(fs.existsSync(connectionFilePath(home)), false, "the connection file is removed on exit");
  fs.rmSync(home, { recursive: true, force: true });
});

function address(events) { return events.address() || {}; }
