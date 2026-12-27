"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const { createIslandHub } = require("./island-hub.cjs");
const { createMediaBridge, parseMediaLine, MONITOR_SCRIPT, PAUSED_VISIBLE_MS } = require("./media-bridge.cjs");

const session = (extra = {}) => JSON.stringify({
  state: "session", status: 4, title: "Blue in Green", artist: "Miles Davis", app: "Spotify.exe",
  canPlayPause: true, canNext: true, canPrevious: false, ...extra,
});

test("parsing: playing and paused sessions are shown, everything else is hidden", () => {
  assert.equal(parseMediaLine(session()).status, "playing");
  assert.equal(parseMediaLine(session({ status: 5 })).status, "paused");
  for (const status of [0, 1, 2, 3, 99]) assert.equal(parseMediaLine(session({ status })), null, `status ${status}`);
  assert.equal(parseMediaLine(session({ title: "  " })), null);
  assert.equal(parseMediaLine('{"state":"none"}'), null);
  assert.equal(parseMediaLine("garbage"), undefined);
  assert.equal(parseMediaLine('{"state":"other"}'), undefined);
  assert.deepEqual(
    (({ canPlayPause, canNext, canPrevious }) => ({ canPlayPause, canNext, canPrevious }))(parseMediaLine(session())),
    { canPlayPause: true, canNext: true, canPrevious: false }
  );
});

test("the monitor script is read-only: it never sends keys or starts programs", () => {
  assert.doesNotMatch(MONITOR_SCRIPT, /TryTogglePlayPause|TrySkip|Start-Process|SendKeys|Invoke-WebRequest/);
});

function harness({ platform = "win32", allowed = true, getRobot = null, log = { warn() {} } } = {}) {
  let clock = 1_000_000;
  const timers = [];
  const spawned = [];
  const executed = [];
  const sent = [];
  const hub = createIslandHub({
    send: (channel, payload) => sent.push(payload),
    now: () => clock,
    setTimer: (fn) => { const t = { fn, cleared: false, unref() {} }; timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.cleared = true; },
    log: { warn() {} },
  });
  const state = { allowed };
  const bridge = createMediaBridge({
    platform,
    hub,
    isAllowed: () => state.allowed,
    getRobot,
    spawnProcess: (command, args) => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.kill = () => { child.killed = true; };
      spawned.push({ command, args, child });
      return child;
    },
    execFileProcess: (command, args, options, callback) => { executed.push({ command, args }); callback(null); },
    now: () => clock,
    setTimer: (fn) => { const t = { fn, cleared: false, unref() {} }; timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.cleared = true; },
    log,
  });
  return { bridge, hub, spawned, executed, state, advance: (ms) => { clock += ms; }, timers };
}

test("unsupported platforms and missing consent start nothing, and the source stays hidden", () => {
  const linux = harness({ platform: "linux" });
  linux.bridge.sync();
  assert.equal(linux.spawned.length, 0);
  assert.equal(linux.bridge.supported, false);
  assert.equal(linux.hub.snapshot().length, 0);

  const denied = harness({ allowed: false });
  denied.bridge.sync();
  assert.equal(denied.spawned.length, 0, "no desktop-wide monitoring without the user's consent");
});

test("a playing track appears with its supported controls only", () => {
  const h = harness();
  h.bridge.sync();
  assert.equal(h.spawned.length, 1);
  assert.equal(h.spawned[0].command, "powershell.exe");
  h.spawned[0].child.stdout.emit("data", Buffer.from(`${session()}\n`));
  const [activity] = h.hub.snapshot();
  assert.equal(activity.id, "media:session");
  assert.equal(activity.title, "Blue in Green");
  assert.equal(activity.detail, "Miles Davis");
  assert.equal(activity.status, "active");
  assert.deepEqual(activity.actions.map((a) => a.id), ["play-pause", "next"], "no Previous when the app does not support it");
  assert.equal(activity.progress, undefined);
});

test("partial lines are buffered, and the track disappears when nothing is playing", () => {
  const h = harness();
  h.bridge.sync();
  const out = h.spawned[0].child.stdout;
  const line = `${session()}\n`;
  out.emit("data", Buffer.from(line.slice(0, 20)));
  assert.equal(h.hub.snapshot().length, 0);
  out.emit("data", Buffer.from(line.slice(20)));
  assert.equal(h.hub.snapshot().length, 1);
  out.emit("data", Buffer.from('{"state":"none"}\n'));
  assert.equal(h.hub.snapshot().length, 0);
});

test("play/pause runs a short-lived control command through the hub", async () => {
  const h = harness();
  h.bridge.sync();
  h.spawned[0].child.stdout.emit("data", Buffer.from(`${session()}\n`));
  assert.deepEqual(await h.hub.handleAction("media:session", "play-pause"), { ok: true });
  assert.equal(h.executed.length, 1);
  const script = Buffer.from(h.executed[0].args.at(-1), "base64").toString("utf16le");
  assert.match(script, /TryTogglePlayPauseAsync/);
  assert.deepEqual(await h.hub.handleAction("media:session", "previous"), { ok: false, reason: "unsupported" });
});

test("fast-path robotjs media key tap executes instantly without spawning powershell", async () => {
  const taps = [];
  const fakeRobot = {
    keyTap: (key) => taps.push(key),
  };
  const h = harness({ getRobot: () => fakeRobot });
  h.bridge.sync();
  h.spawned[0].child.stdout.emit("data", Buffer.from(`${session()}\n`));
  assert.deepEqual(await h.hub.handleAction("media:session", "play-pause"), { ok: true });
  assert.deepEqual(taps, ["audio_play"]);
  assert.equal(h.executed.length, 0, "no powershell process spawned when robotjs keyTap is available");

  // Check optimistic update in hub
  const [optimistic] = h.hub.snapshot();
  assert.equal(optimistic.status, "paused");
});

test("a track paused for a long time stops occupying the notch", () => {
  const h = harness();
  h.bridge.sync();
  h.spawned[0].child.stdout.emit("data", Buffer.from(`${session({ status: 5 })}\n`));
  const paused = h.hub.snapshot()[0];
  assert.equal(paused.status, "paused");
  assert.equal(paused.actions.find((a) => a.id === "play-pause").label, "Play");
  h.advance(PAUSED_VISIBLE_MS + 1);
  h.spawned[0].child.stdout.emit("data", Buffer.from(`${session({ status: 5, title: "Blue in Green " })}\n`));
  assert.equal(h.hub.snapshot().length, 0);
});

test("revoking consent stops the monitor and clears the track", () => {
  const h = harness();
  h.bridge.sync();
  h.spawned[0].child.stdout.emit("data", Buffer.from(`${session()}\n`));
  h.state.allowed = false;
  h.bridge.sync();
  assert.equal(h.spawned[0].child.killed, true);
  assert.equal(h.hub.snapshot().length, 0);
});

test("a crashed monitor restarts a limited number of times", () => {
  const h = harness();
  h.bridge.sync();
  for (let i = 0; i < 6; i += 1) {
    const current = h.spawned.at(-1).child;
    current.emit("exit");
    for (const timer of h.timers.splice(0)) if (!timer.cleared) timer.fn();
  }
  assert.equal(h.spawned.length, 4, "one start plus three restarts");
});

const ART = `/9j/${"A".repeat(300)}`;

test("cover art: a small JPEG from the monitor reaches the activity as a data URL", () => {
  assert.equal(parseMediaLine(session({ art: ART })).artwork, `data:image/jpeg;base64,${ART}`);
  assert.equal(parseMediaLine(session()).artwork, undefined);
  assert.equal(parseMediaLine(session({ art: "" })).artwork, undefined);
  const h = harness();
  h.bridge.sync();
  h.spawned[0].child.stdout.emit("data", Buffer.from(`${session({ art: ART })}\n`));
  assert.equal(h.hub.snapshot()[0].artwork, `data:image/jpeg;base64,${ART}`);
});

test("cover art: anything that is not a bounded base64 JPEG is dropped and the track still shows", () => {
  for (const art of ["iVBORw0KGgo=", "/9j/<script>", `/9j/${"A".repeat(90_000)}`, 7, {}]) {
    const parsed = parseMediaLine(session({ art }));
    assert.equal(parsed.artwork, undefined, String(art).slice(0, 20));
    assert.equal(parsed.title, "Blue in Green");
  }
});

test("cover art: a long line (art included) is not truncated by the line buffer", () => {
  const h = harness();
  h.bridge.sync();
  const big = `/9j/${"A".repeat(59_000)}`;
  const line = `${session({ art: big })}\n`;
  const out = h.spawned[0].child.stdout;
  for (let i = 0; i < line.length; i += 8_000) out.emit("data", Buffer.from(line.slice(i, i + 8_000)));
  assert.equal(h.hub.snapshot()[0].artwork.length, `data:image/jpeg;base64,${big}`.length);
});

test("cover art: the monitor reads it best-effort and the control scripts never touch it", () => {
  assert.match(MONITOR_SCRIPT, /Get-Art/);
  assert.match(MONITOR_SCRIPT, /try \{[\s\S]*Add-Type -AssemblyName System\.Drawing[\s\S]*\} catch/, "loading the image types cannot stop the monitor");
  assert.doesNotMatch(MONITOR_SCRIPT, /Invoke-WebRequest|Start-Process|DownloadFile|\[System\.Net/);
});

test("cover art: the script decodes from a plain memory copy and resolves the stream overload by reflection", () => {
  assert.match(MONITOR_SCRIPT, /GetMethods\(\)[\s\S]*AsStreamForRead/, "the overload is found by reflection, like AsTask");
  assert.match(MONITOR_SCRIPT, /asStreamForRead\.Invoke\(/);
  assert.doesNotMatch(MONITOR_SCRIPT, /\]::AsStreamForRead\(/, "no direct call: PowerShell cannot pick the overload on a Windows Runtime object");
  assert.match(MONITOR_SCRIPT, /\$source\.CopyTo\(\$memory\)[\s\S]*FromStream\(\$memory\)/);
});

test("cover art: why there is none is logged once per change, not on every poll", () => {
  const lines = [];
  const h = harness({ log: { warn() {}, info: (message) => lines.push(message) } });
  h.bridge.sync();
  const out = h.spawned[0].child.stdout;
  const emit = (extra) => out.emit("data", Buffer.from(`${session(extra)}\n`));
  emit({ art: "", artInfo: "error: Cannot find an overload for AsStreamForRead" });
  emit({ art: "", artInfo: "error: Cannot find an overload for AsStreamForRead", canNext: false });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /Blue in Green.*Cannot find an overload/);
  emit({ art: ART, artInfo: "ok" });
  assert.equal(lines.length, 2);
  assert.match(lines[1], /: ok$/);
  emit({ art: ART, artInfo: "ok", status: 5 });
  assert.equal(lines.length, 2, "pausing the same track logs nothing new");
});

test("cover art: a long or multi-line diagnostic is clipped to one safe line", () => {
  const parsed = parseMediaLine(session({ artInfo: `bad\nthing ${"x".repeat(400)}` }));
  assert.equal(parsed.artInfo.includes("\n"), false);
  assert.ok(parsed.artInfo.length <= 160);
});
