"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { MAX_VISIBLE_MS, RING_SIZE, createPointerRing, getRingBounds } = require("./pointer-ring.cjs");

const display = { x: 0, y: 0, width: 1920, height: 1080 };

test("the ring is centred on the cursor", () => {
  assert.deepEqual(getRingBounds({ x: 500, y: 400 }, display), { x: 462, y: 362, width: RING_SIZE, height: RING_SIZE });
});

test("the ring stays on the display near its edges", () => {
  assert.deepEqual(getRingBounds({ x: 2, y: 2 }, display), { x: 0, y: 0, width: RING_SIZE, height: RING_SIZE });
  assert.deepEqual(getRingBounds({ x: 1919, y: 1079 }, display), {
    x: 1920 - RING_SIZE,
    y: 1080 - RING_SIZE,
    width: RING_SIZE,
    height: RING_SIZE,
  });
});

test("the ring follows a cursor on a display with a negative origin", () => {
  const left = { x: -1920, y: 0, width: 1920, height: 1080 };
  assert.deepEqual(getRingBounds({ x: -1000, y: 500 }, left), { x: -1038, y: 462, width: RING_SIZE, height: RING_SIZE });
});

function harness() {
  const created = [];
  const timers = { intervals: [], timeouts: [], cleared: [] };
  class FakeWindow {
    constructor(options) {
      this.options = options;
      this.destroyed = false;
      this.bounds = null;
      this.calls = [];
      this.handlers = {};
      this.webContents = { setWindowOpenHandler: () => undefined, on: () => undefined };
      created.push(this);
    }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
    setBounds(bounds) { this.bounds = bounds; }
    setIgnoreMouseEvents(...args) { this.calls.push(["ignore", ...args]); }
    setAlwaysOnTop(...args) { this.calls.push(["top", ...args]); }
    once(event, handler) { this.handlers[event] = handler; }
    showInactive() { this.calls.push(["showInactive"]); }
    loadURL() { this.calls.push(["load"]); return Promise.resolve(); }
  }
  let cursor = { x: 300, y: 300 };
  const ring = createPointerRing({
    BrowserWindow: FakeWindow,
    screen: {
      getCursorScreenPoint: () => cursor,
      getDisplayNearestPoint: () => ({ bounds: display }),
    },
    setIntervalFn: (fn, ms) => { timers.intervals.push({ fn, ms }); return timers.intervals.length; },
    clearIntervalFn: (id) => timers.cleared.push(["interval", id]),
    setTimeoutFn: (fn, ms) => { timers.timeouts.push({ fn, ms }); return timers.timeouts.length; },
    clearTimeoutFn: (id) => timers.cleared.push(["timeout", id]),
  });
  return { ring, created, timers, moveCursor: (next) => { cursor = next; } };
}

test("the ring window never takes input or focus and sits above other windows", () => {
  const { ring, created } = harness();
  ring.show();
  const [window] = created;
  assert.equal(window.options.focusable, false);
  assert.equal(window.options.transparent, true);
  assert.equal(window.options.skipTaskbar, true);
  assert.equal(window.options.webPreferences.nodeIntegration, false);
  assert.equal(window.options.webPreferences.sandbox, true);
  assert.deepEqual(window.calls.find((call) => call[0] === "ignore"), ["ignore", true]);
  assert.deepEqual(window.calls.find((call) => call[0] === "top"), ["top", true, "screen-saver"]);
  assert.deepEqual(window.bounds, { x: 262, y: 262, width: RING_SIZE, height: RING_SIZE });
  window.handlers["ready-to-show"]();
  assert.ok(window.calls.some((call) => call[0] === "showInactive"));
});

test("showing twice reuses the window and renews its time on screen", () => {
  const { ring, created, timers } = harness();
  ring.show();
  ring.show();
  assert.equal(created.length, 1);
  assert.equal(timers.timeouts.length, 2);
  assert.ok(timers.cleared.some(([kind]) => kind === "timeout"));
});

test("it follows the cursor on every tick", () => {
  const { ring, created, timers, moveCursor } = harness();
  ring.show();
  moveCursor({ x: 900, y: 700 });
  timers.intervals[0].fn();
  assert.deepEqual(created[0].bounds, { x: 862, y: 662, width: RING_SIZE, height: RING_SIZE });
});

test("hiding destroys the window and stops both timers", () => {
  const { ring, created, timers } = harness();
  ring.show();
  assert.equal(ring.isVisible(), true);
  ring.hide();
  assert.equal(created[0].destroyed, true);
  assert.equal(ring.isVisible(), false);
  assert.equal(timers.cleared.filter(([kind]) => kind === "interval").length, 1);
  assert.equal(timers.cleared.filter(([kind]) => kind === "timeout").length, 1);
  ring.hide(); // harmless when already hidden
});

test("it removes itself after its maximum time even if nobody hides it", () => {
  const { ring, created, timers } = harness();
  ring.show();
  assert.equal(timers.timeouts[0].ms, MAX_VISIBLE_MS);
  timers.timeouts[0].fn();
  assert.equal(created[0].destroyed, true);
  assert.equal(ring.isVisible(), false);
});

test("a new ring can be shown after the last one was hidden", () => {
  const { ring, created } = harness();
  ring.show();
  ring.hide();
  ring.show();
  assert.equal(created.length, 2);
  assert.equal(ring.isVisible(), true);
});
