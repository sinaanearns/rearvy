"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createIslandHub, normalizeActivity, isIslandAppPath, MAX_ACTIVITIES } = require("./island-hub.cjs");

function fakeTimers() {
  const pending = [];
  return {
    setTimer: (fn, ms) => { const timer = { fn, ms, cleared: false, unref() {} }; pending.push(timer); return timer; },
    clearTimer: (timer) => { if (timer) timer.cleared = true; },
    run() { for (const timer of pending.splice(0)) if (!timer.cleared) timer.fn(); },
    pending,
  };
}

function setup() {
  const timers = fakeTimers();
  const sent = [];
  const hub = createIslandHub({ send: (channel, payload) => sent.push({ channel, payload }), now: () => 1_000_000, log: { warn() {} }, ...timers });
  return { hub, sent, timers };
}

const media = (extra = {}) => ({
  id: "media:session", kind: "media", source: "media", title: "Blue in Green", detail: "Miles Davis",
  actions: [{ id: "play-pause", label: "Pause", primary: true }, { id: "next", label: "Next" }], ...extra,
});

test("only supported native kinds, sources and actions are accepted", () => {
  assert.equal(normalizeActivity({ ...media(), kind: "approval" }), null);
  assert.equal(normalizeActivity({ ...media(), source: "power" }), null);
  assert.equal(normalizeActivity({ ...media(), id: "power:x" }), null, "the id must belong to its source");
  assert.equal(normalizeActivity({ ...media(), title: "   " }), null);
  assert.equal(normalizeActivity(null), null);
  const clean = normalizeActivity(media({ actions: [{ id: "play-pause", label: "Pause" }, { id: "stop", label: "Stop" }, { id: "play-pause", label: "Dup" }] }));
  assert.deepEqual(clean.actions.map((a) => a.id), ["play-pause"]);
});

test("progress is kept only when it is a real percentage", () => {
  const base = { id: "update:download", kind: "download", source: "update", title: "Downloading update" };
  assert.deepEqual(normalizeActivity({ ...base, progress: { kind: "percent", percent: 68.4 } }).progress, { kind: "percent", percent: 68 });
  for (const percent of [Number.NaN, Infinity, -1, 101, "50"]) {
    assert.equal(normalizeActivity({ ...base, progress: { kind: "percent", percent } }).progress, undefined, String(percent));
  }
  assert.equal(normalizeActivity({ ...base, progress: { kind: "steps", current: 1, total: 2 } }).progress, undefined);
  assert.equal(normalizeActivity({ ...base }).progress, undefined);
});

test("text is cleaned and bounded, and a source cannot claim a future update time", () => {
  const out = normalizeActivity(media({ title: "A\u0000\nB", detail: "x".repeat(900), updatedAt: 9_999_999 }), 1_000_000);
  assert.equal(out.title, "A B");
  assert.equal(out.detail.length, 400);
  assert.equal(out.updatedAt, 1_000_000);
});

test("publishing is throttled to one update per interval and sends the whole set", () => {
  const { hub, sent, timers } = setup();
  hub.publish(media());
  hub.publish(media({ title: "So What" }));
  hub.publish({ id: "update:download", kind: "download", source: "update", title: "Downloading update", progress: { kind: "percent", percent: 10 } });
  assert.equal(sent.length, 0);
  timers.run();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].channel, "desktop:island:activities");
  assert.deepEqual(sent[0].payload.map((a) => a.id).sort(), ["media:session", "update:download"]);
  assert.equal(sent[0].payload.find((a) => a.id === "media:session").title, "So What");
});

test("clearing a source removes everything it published", () => {
  const { hub, sent, timers } = setup();
  hub.publish(media());
  hub.publish({ id: "power:battery", kind: "device", source: "power", title: "Battery low · 14%" });
  timers.run();
  hub.clearSource("media");
  timers.run();
  assert.deepEqual(sent.at(-1).payload.map((a) => a.id), ["power:battery"]);
});

test("the dock can ask for the current set again after it reloads", () => {
  const { hub, sent } = setup();
  hub.publish(media());
  hub.resend();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].payload.length, 1);
});

test("the number of native activities is bounded", () => {
  const { hub } = setup();
  for (let i = 0; i < MAX_ACTIVITIES; i += 1) assert.equal(hub.publish({ id: `media:${i}`, kind: "media", source: "media", title: `t${i}` }), true);
  assert.equal(hub.publish({ id: "media:extra", kind: "media", source: "media", title: "extra" }), false);
  assert.equal(hub.publish({ id: "media:0", kind: "media", source: "media", title: "updated" }), true, "existing ids still update");
});

test("an action runs only if the activity offers it and a handler exists", async () => {
  const { hub } = setup();
  const calls = [];
  hub.publish(media(), { actions: { "play-pause": () => calls.push("toggle"), next: () => { throw new Error("boom"); } } });
  assert.deepEqual(await hub.handleAction("media:session", "play-pause"), { ok: true });
  assert.deepEqual(await hub.handleAction("media:session", "previous"), { ok: false, reason: "unsupported" });
  assert.deepEqual(await hub.handleAction("media:session", "stop"), { ok: false, reason: "unsupported" });
  assert.deepEqual(await hub.handleAction("nope:1", "play-pause"), { ok: false, reason: "unsupported" });
  assert.deepEqual(await hub.handleAction("media:session", "next"), { ok: false, reason: "failed" });
  assert.deepEqual(calls, ["toggle"]);
});

test("a notice with a lifetime removes itself", () => {
  const { hub, sent, timers } = setup();
  hub.publish({ id: "update:download", kind: "download", source: "update", title: "Update ready" }, { ttlMs: 600_000 });
  timers.run(); // flush the throttled send (the expiry timer is the second one)
  assert.equal(hub.snapshot().length, 0, "the expiry timer fired in this fake clock");
  assert.equal(sent.at(-1).payload.length, 0);
});

test("the notch can open only known in-app destinations", () => {
  for (const ok of ["/chat/abc_123", "/projects/p1/chat/c1", "/work/autonomous", "/work/tasks", "/insights"]) assert.equal(isIslandAppPath(ok), true, ok);
  for (const bad of ["https://evil.example", "//evil.example", "/settings", "/chat/", "/chat/a/b", "/chat/a?x=1", "/work/../admin", "javascript:alert(1)", "", null, 5]) {
    assert.equal(isIslandAppPath(bad), false, String(bad));
  }
});

test("only media may carry cover art, and only as a bounded base64 JPEG", () => {
  const jpeg = `data:image/jpeg;base64,/9j/${"A".repeat(100)}`;
  const media = { id: "media:session", kind: "media", source: "media", title: "Track" };
  assert.equal(normalizeActivity({ ...media, artwork: jpeg }).artwork, jpeg);
  for (const artwork of ["https://example.com/a.jpg", "data:image/png;base64,iVBORw0KGgo=", "data:image/svg+xml;base64,PHN2Zz4=", `data:image/jpeg;base64,/9j/${"A".repeat(90_000)}`, null, 5]) {
    assert.equal(normalizeActivity({ ...media, artwork }).artwork, undefined);
  }
  assert.equal(normalizeActivity({ id: "update:download", kind: "download", source: "update", title: "Update", artwork: jpeg }).artwork, undefined);
});
