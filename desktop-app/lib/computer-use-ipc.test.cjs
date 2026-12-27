const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

function setup({ enabled = true } = {}) {
  const handlers = new Map(), sent = [], calls = [];
  const mainFrame = {};
  const dock = { id: 2, mainFrame, isDestroyed: () => false, send: (...args) => sent.push(args) };
  const trusted = { sender: dock, senderFrame: mainFrame };
  const identity = { userId: "owner", token: "x".repeat(30), sessionId: "a".repeat(64) };
  const instances = [];
  class Session {
    constructor(options) { this.options = options; this.executor = { currentWorkflow: { source: "agent-s" } }; instances.push(this); }
    async start(input) { this.state = { ...input, state: "running" }; return this.state; }
    snapshot() { return this.state; }
    control(action, id) { calls.push([action, id]); return this.state; }
    stop() { calls.push(["stop"]); }
  }
  class Host { health() { return { ready: true }; } }
  const sandboxModule = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "computer-use-ipc.cjs"), "utf8"), {
    module: sandboxModule, URL, AbortSignal, process: { platform: "win32", env: { REARVY_AGENT_S_ENABLED: enabled ? "1" : "0" } },
    fetch: async (_url, options) => ({ ok: true, json: async () => ({ descriptor: { userId: options.headers.Authorization === `Bearer ${identity.token}` ? "owner" : "other" } }) }),
    require: name => {
      if (name === "./computer-use-process.cjs") return { ComputerUseProcess: Host, runtimePaths: () => ({}) };
      if (name === "./computer-use-session.cjs") return { ComputerUseSession: Session };
      if (name === "./computer-use-observation.cjs") return { createObserver: () => {} };
      if (name === "./computer-use-takeover.cjs") return { startTakeoverMonitor() {} };
      if (name === "robotjs") return {};
      throw new Error(name);
    },
  });
  sandboxModule.exports.setupComputerUseIPC({ ipcMain: { handle: (name, fn) => handlers.set(name, fn) }, electron: {}, packaged: true,
    isTrustedSender: event => event.sender === dock, getOrigin: () => "https://rearvy.example", getExecutor: () => ({}), openReview() {} });
  const invoke = (name, input = identity, event = trusted) => Promise.resolve().then(() => handlers.get(`desktop:computer-use:${name}`)(event, input));
  return { invoke, trusted, identity, calls, instance: () => instances.at(-1), sent };
}
test("computer use stays disabled until the desktop flag is explicitly enabled", async () => {
  const f = setup({ enabled: false });
  const health = await f.invoke("health");
  assert.equal(health.enabled, false);
  assert.equal(health.ready, false);
  assert.equal(health.error, "Computer use is available on Windows when enabled.");
  await assert.rejects(f.invoke("start"), /Agent S is disabled/);
});

test("untrusted and subframe IPC callers cannot inspect or control sessions", async () => {
  const f = setup();
  for (const method of ["health", "start", "status", "control", "logout"]) {
    await assert.rejects(f.invoke(method, f.identity, { sender: {} }), /Untrusted/);
    await assert.rejects(f.invoke(method, f.identity, { ...f.trusted, senderFrame: {} }), /Untrusted/);
  }
});
test("Maria dock can start and follow a task with no main window", async () => {
  const f = setup();
  assert.equal((await f.invoke("start")).state, "running");
  assert.equal((await f.invoke("status")).userId, "owner");
  await f.invoke("control", { ...f.identity, action: "pause" }); assert.equal(f.calls[0][0], "pause");
  f.instance().options.broadcast({ userId: "other" }); assert.equal(f.sent.length, 0);
  f.instance().options.broadcast({ userId: "owner" }); assert.equal(f.sent.length, 2);
  await f.invoke("logout"); assert.equal(f.calls.at(-1)[0], "stop");
});
test("renderer user id cannot override authenticated ownership", async () => {
  const f = setup(); await f.invoke("start");
  await assert.rejects(f.invoke("status", { ...f.identity, userId: "other" }), /different user/);
  await assert.rejects(f.invoke("control", { ...f.identity, token: "y".repeat(30), action: "approve" }), /Invalid session identity/);
  await assert.rejects(f.invoke("start", { ...f.identity, token: "y".repeat(30) }), /different user/);
});
