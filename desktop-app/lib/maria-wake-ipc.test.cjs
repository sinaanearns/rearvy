"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const main = fs.readFileSync(path.join(__dirname, "../main.cjs"), "utf8");
const start = main.indexOf('  ipcMain.handle("desktop:dictation:start-wake-listening"');
const end = main.indexOf('  ipcMain.handle("desktop:dictation:set-active"', start);
assert.ok(start >= 0 && end > start);

function handlers(trusted) {
  const callbacks = new Map();
  // Only IPC and sender checks are supplied. Any attempt to create a recognizer
  // or a capture window would fail this test.
  vm.runInNewContext(main.slice(start, end), {
    ipcMain: { handle: (name, callback) => callbacks.set(name, callback) },
    isDictationOverlaySender: () => trusted,
  });
  return callbacks;
}

test("legacy wake start requests are refused without opening the microphone", async () => {
  const callback = handlers(true).get("desktop:dictation:start-wake-listening");
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = await callback({});
    assert.equal(result.ok, false);
    assert.match(result.reason, /disabled.*Ask Maria/);
  }
});

test("legacy wake stop requests remain safe and idempotent", async () => {
  const callback = handlers(true).get("desktop:dictation:stop-wake-listening");
  assert.equal((await callback({})).ok, true);
  assert.equal((await callback({})).ok, true);
});

test("legacy wake endpoints still reject untrusted renderers", async () => {
  for (const callback of handlers(false).values()) {
    await assert.rejects(callback({}), /untrusted renderer/);
  }
});
