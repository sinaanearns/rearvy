"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { GESTURE_TTL_MS, MAX_POINTS, createPointerGestureTracker } = require("./pointer-gesture.cjs");
const { captureGestureContext } = require("./pointer-gesture-context.cjs");

test("cursor movement is discarded until enabled and Ctrl+Alt is deliberately held", () => {
  let reads = 0;
  const tracker = createPointerGestureTracker({ point: () => { reads += 1; return { x: 10, y: 20 }; } });
  tracker.key({ ctrlKey: true, altKey: true }); tracker.sample();
  assert.equal(reads, 0);
  tracker.setEnabled(true);
  tracker.sample();
  assert.equal(reads, 0);
  tracker.key({ ctrlKey: true, altKey: true });
  tracker.key({ ctrlKey: false, altKey: true });
  assert.deepEqual(tracker.consume().points, [{ x: 10, y: 20 }]);
  assert.equal(tracker.consume(), null);
});

test("gestures are bounded, expire, and are cleared when a session or permission ends", () => {
  let time = 0;
  let x = 0;
  const tracker = createPointerGestureTracker({ point: () => ({ x: x += 10, y: 20 }), now: () => time });
  tracker.setEnabled(true); tracker.key({ ctrlKey: true, altKey: true });
  for (let i = 0; i < 1200; i++) tracker.sample();
  tracker.key({ ctrlKey: false });
  assert.ok(tracker.consume().points.length <= MAX_POINTS);
  tracker.key({ ctrlKey: true, altKey: true }); tracker.key({});
  time += GESTURE_TTL_MS + 1;
  assert.equal(tracker.consume(), null);
  tracker.key({ ctrlKey: true, altKey: true }); tracker.setEnabled(false);
  assert.equal(tracker.consume(), null);
});

test("a gesture stays on its original monitor and maps DIPs to screenshot pixels", async () => {
  const display = { id: 2, bounds: { x: -800, y: 0, width: 800, height: 600 }, size: { width: 800, height: 600 }, scaleFactor: 2 };
  const context = await captureGestureContext({
    screen: { getCursorScreenPoint: () => ({ x: 100, y: 200 }), getDisplayNearestPoint: (point) => { assert.ok(point.x < 0); return display; } },
    gesture: { points: [{ x: -400, y: 300 }, { x: -200, y: 400 }, { x: 200, y: 200 }] },
    desktopCapturer: { getSources: async () => [{ id: "screen:2", display_id: "2", thumbnail: { isEmpty: () => false, getSize: () => ({ width: 1600, height: 1200 }), toJPEG: () => Buffer.from("jpeg") } }] },
  });
  assert.deepEqual(context.gesture.points, [{ x: 800, y: 600 }, { x: 1200, y: 800 }]);
  assert.deepEqual(context.cursor, { x: 1200, y: 800 });
});

test("a held chord cannot restart an expired or consumed gesture without release", () => {
  let time = 0;
  let reads = 0;
  const tracker = createPointerGestureTracker({ point: () => { reads += 1; return { x: 10, y: 20 }; }, now: () => time });
  tracker.setEnabled(true);
  tracker.key({ ctrlKey: true, altKey: true });
  time = 31_000;
  assert.equal(tracker.consume(), null);
  tracker.key({ ctrlKey: true, altKey: true });
  tracker.sample();
  assert.equal(reads, 1);
  tracker.key({});
  tracker.key({ ctrlKey: true, altKey: true });
  assert.equal(tracker.consume().points.length, 1);
  tracker.key({ ctrlKey: true, altKey: true });
  assert.equal(tracker.consume(), null);
});

test("size reports how much was drawn, while drawing and after release", () => {
  let x = 0;
  const tracker = createPointerGestureTracker({ point: () => ({ x: x += 20, y: 5 }) });
  tracker.setEnabled(true);
  assert.equal(tracker.size(), 0);
  tracker.key({ ctrlKey: true, altKey: true });
  for (let i = 0; i < 9; i++) tracker.sample();
  assert.equal(tracker.size(), 10);
  tracker.key({ ctrlKey: false, altKey: true });
  assert.equal(tracker.size(), 10, "the finished trail is still counted until it is consumed");
  tracker.consume();
  assert.equal(tracker.size(), 0);
});
