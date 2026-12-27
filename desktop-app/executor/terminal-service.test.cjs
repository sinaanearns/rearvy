"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const Module = require("node:module");

// terminal-service spawns a real shell and requires electron at setup time, so
// both are stubbed for the whole harness: the point of these tests is that an
// untrusted renderer never reaches spawn() at all.
function withTerminalHarness(run) {
  const servicePath = require.resolve("./terminal-service.cjs");
  const spawnCalls = [];
  const outputHandlers = {};
  const fakeChild = {
    pid: 4242,
    stdout: { on: (event, handler) => { outputHandlers[event] = handler; } },
    stderr: { on: () => {} },
    on: () => {},
    kill: () => {},
    unref: () => {},
  };
  const stubs = {
    child_process: {
      spawn: (...args) => {
        spawnCalls.push(args);
        return fakeChild;
      },
      exec: () => {},
    },
    electron: { app: { isPackaged: false, on: () => {} } },
  };

  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
    return originalLoad.call(this, request, parent, isMain);
  };
  delete require.cache[servicePath];

  try {
    const { setupTerminalIPC } = require("./terminal-service.cjs");
    const handlers = new Map();
    setupTerminalIPC(
      { handle: (channel, handler) => handlers.set(channel, handler) },
      { isTrustedSender: (event) => event.sender.origin === "rearvy" },
    );
    return run({ handlers, spawnCalls, outputHandlers });
  } finally {
    Module._load = originalLoad;
    delete require.cache[servicePath];
  }
}

const sender = (origin) => {
  const messages = [];
  return {
    sender: { origin, isDestroyed: () => false, send: (...args) => messages.push(args) },
    messages,
  };
};

test("terminal IPC refuses to spawn a shell for an untrusted renderer", async () => {
  await withTerminalHarness(async ({ handlers, spawnCalls }) => {
    const untrusted = sender("https://attacker.example");

    const run = await handlers.get("desktop:terminal:run")(untrusted, { command: "calc.exe" });
    assert.equal(run.success, false);
    assert.match(run.error, /untrusted renderer/);
    assert.equal(spawnCalls.length, 0, "no shell may be spawned for an untrusted renderer");

    const external = await handlers.get("desktop:terminal:open-external")(untrusted, "C:/");
    assert.equal(external.success, false);
    assert.match(external.error, /untrusted renderer/);
    assert.equal(spawnCalls.length, 0, "no terminal may be opened for an untrusted renderer");

    const stop = await handlers.get("desktop:terminal:stop")(untrusted, "pid_1");
    assert.equal(stop.success, false);
    assert.match(stop.error, /untrusted renderer/);
  });
});

test("terminal IPC sends output to the window that started the command", async () => {
  await withTerminalHarness(async ({ handlers, spawnCalls, outputHandlers }) => {
    const trusted = sender("rearvy");

    const run = await handlers.get("desktop:terminal:run")(trusted, { command: "echo hi" });
    assert.equal(run.success, true);
    assert.equal(spawnCalls.length, 1);
    assert.equal(spawnCalls[0][0], "powershell.exe");
    outputHandlers.data(Buffer.from("hello"));
    assert.deepEqual(trusted.messages.at(-1), ["desktop:terminal:output", {
      id: run.processId,
      type: "stdout",
      data: "hello",
    }]);
  });
});
