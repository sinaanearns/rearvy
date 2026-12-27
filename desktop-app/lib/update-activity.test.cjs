"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createIslandHub } = require("./island-hub.cjs");
const { createUpdateActivityPublisher, READY_VISIBLE_MS } = require("./update-activity.cjs");

function setup() {
  const timers = [];
  const hub = createIslandHub({
    send() {}, log: { warn() {} },
    setTimer: (fn, ms) => { const t = { fn, ms, cleared: false, unref() {} }; timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.cleared = true; },
  });
  let installs = 0;
  const publish = createUpdateActivityPublisher(hub, { install: () => { installs += 1; } });
  return { hub, publish, installs: () => installs, timers };
}

const base = { downloading: false, downloaded: false, updateAvailable: false, downloadPercent: null, latestVersion: null, lastError: null };

test("a download shows the updater's real percentage", () => {
  const { hub, publish } = setup();
  publish({ ...base, updateAvailable: true, downloading: true, downloadPercent: 68.2, latestVersion: "0.1.36" });
  const [item] = hub.snapshot();
  assert.equal(item.title, "Downloading update");
  assert.deepEqual(item.progress, { kind: "percent", percent: 68 });
  assert.equal(item.actions.length, 0, "the updater has no cancel, so none is offered");
});

test("with no reported percentage nothing is invented", () => {
  const { hub, publish } = setup();
  publish({ ...base, updateAvailable: true, downloading: true, downloadPercent: null });
  assert.equal(hub.snapshot()[0].progress, undefined);
});

test("a finished download offers Restart, which really installs, and then expires", async () => {
  const { hub, publish, installs, timers } = setup();
  publish({ ...base, updateAvailable: true, downloaded: true, downloadPercent: 100, latestVersion: "0.1.36" });
  const [item] = hub.snapshot();
  assert.equal(item.title, "Update ready");
  assert.deepEqual(item.actions.map((a) => a.id), ["install"]);
  assert.deepEqual(await hub.handleAction("update:download", "install"), { ok: true });
  assert.equal(installs(), 1);
  assert.ok(timers.some((t) => t.ms === READY_VISIBLE_MS));
});

test("unrelated updater changes do not restart the ready timer", () => {
  const { publish, timers } = setup();
  const ready = { ...base, updateAvailable: true, downloaded: true, downloadPercent: 100 };
  publish(ready);
  const before = timers.length;
  publish({ ...ready, lastCheckedAt: 123 });
  assert.equal(timers.length, before);
});

test("idle and not-available states leave nothing on the notch; a failure is shown honestly", () => {
  const { hub, publish } = setup();
  publish({ ...base, updateAvailable: true, downloading: true, downloadPercent: 10 });
  publish(base);
  assert.equal(hub.snapshot().length, 0);
  publish({ ...base, updateAvailable: true, lastError: "Network lost" });
  assert.equal(hub.snapshot()[0].status, "failed");
  assert.equal(hub.snapshot()[0].detail, "Network lost");
});
