"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  DICTATION_DOCK_HEIGHT,
  DICTATION_DOCK_WIDTH,
  applyDictationWindowMouseMode,
  getDictationWindowShape,
  normalizeDictationRegion,
  normalizeDictationRegions,
} = require("./dictation-window-shape.cjs");

const W = DICTATION_DOCK_WIDTH;
const H = DICTATION_DOCK_HEIGHT;

test("the dock canvas is large enough for Maria's panel", () => {
  assert.equal(W, 520);
  assert.equal(H, 600);
});

test("collapsed dictation dock exposes an enlarged, centred handle hit target", () => {
  assert.deepEqual(getDictationWindowShape(false), [
    { x: 142, y: 0, width: 236, height: 24 },
  ]);
});

test("a collapsed dock follows its measured silhouette before the controls expand", () => {
  assert.deepEqual(getDictationWindowShape(false, { x: 10, y: 0, width: 400, height: 300 }), [
    { x: 10, y: 0, width: 400, height: 300 },
  ]);
});

test("expanded dictation dock falls back to its toolbar footprint until a region is reported", () => {
  assert.deepEqual(getDictationWindowShape(true), [
    { x: 33, y: 0, width: 454, height: 128 },
  ]);
  assert.deepEqual(getDictationWindowShape(true, null), [
    { x: 33, y: 0, width: 454, height: 128 },
  ]);
});

test("an expanded dock hugs the region the renderer measured", () => {
  assert.deepEqual(getDictationWindowShape(true, { x: 30, y: 0, width: 460, height: 340.4 }), [
    { x: 30, y: 0, width: 460, height: 341 },
  ]);
});

test("a malformed region falls back instead of exposing or hiding the whole window", () => {
  for (const region of [
    { x: Number.NaN, y: 0, width: 100, height: 100 },
    { x: 0, y: 0, width: Infinity, height: 100 },
    { x: "0", y: 0, width: 100, height: 100 },
    { x: 0, y: 0, width: 0, height: 100 },
    { x: 600, y: 0, width: 100, height: 100 },
    { x: 0, y: 700, width: 100, height: 100 },
    [],
    "region",
  ]) {
    assert.deepEqual(getDictationWindowShape(true, region), [
      { x: 33, y: 0, width: 454, height: 128 },
    ], JSON.stringify(region));
  }
});

test("normalizeDictationRegion clamps to the window and keeps integers", () => {
  assert.deepEqual(normalizeDictationRegion({ x: -20, y: -5, width: 700, height: 900 }), {
    x: 0,
    y: 0,
    width: W,
    height: H,
  });
  assert.deepEqual(normalizeDictationRegion({ x: 100.7, y: 0, width: 50.2, height: 20.1 }), {
    x: 100,
    y: 0,
    width: 51,
    height: 21,
  });
  assert.equal(normalizeDictationRegion(null), null);
});

test("Windows uses native hit testing so the transparent window receives clicks only over the dock", () => {
  const calls = [];
  const window = {
    setShape: (shape) => calls.push(["shape", shape]),
    setIgnoreMouseEvents: (...args) => calls.push(["ignore", ...args]),
  };

  const result = applyDictationWindowMouseMode(window, {
    ignoreMouseEvents: true,
    expanded: false,
    platform: "win32",
  });

  assert.equal(result.mode, "native-shape");
  assert.deepEqual(calls, [
    ["shape", [{ x: 142, y: 0, width: 236, height: 24 }]],
    ["ignore", false, { forward: true }],
  ]);
});

test("expanded dock keeps mouse passthrough when the cursor leaves its controls", () => {
  const calls = [];
  const window = {
    setShape: (shape) => calls.push(["shape", shape]),
    setIgnoreMouseEvents: (...args) => calls.push(["ignore", ...args]),
  };

  applyDictationWindowMouseMode(window, {
    ignoreMouseEvents: true,
    expanded: true,
    platform: "win32",
  });

  assert.deepEqual(calls, [
    ["shape", [{ x: 33, y: 0, width: 454, height: 128 }]],
    ["ignore", true, { forward: true }],
  ]);
});

test("the measured region reaches the native shape", () => {
  const calls = [];
  const window = {
    setShape: (shape) => calls.push(["shape", shape]),
    setIgnoreMouseEvents: (...args) => calls.push(["ignore", ...args]),
  };

  applyDictationWindowMouseMode(window, {
    ignoreMouseEvents: false,
    expanded: true,
    region: { x: 28, y: 0, width: 464, height: 380 },
    platform: "win32",
  });

  assert.deepEqual(calls, [
    ["shape", [{ x: 28, y: 0, width: 464, height: 380 }]],
    ["ignore", false, { forward: true }],
  ]);
});

test("macOS keeps the forwarded-mouse fallback", () => {
  const calls = [];
  const window = {
    setShape: (shape) => calls.push(["shape", shape]),
    setIgnoreMouseEvents: (...args) => calls.push(["ignore", ...args]),
  };

  const result = applyDictationWindowMouseMode(window, {
    ignoreMouseEvents: true,
    expanded: false,
    platform: "darwin",
  });

  assert.equal(result.mode, "mouse-forwarding");
  assert.deepEqual(calls, [["ignore", true, { forward: true }]]);
});

test("the notch and its confirmation have separate native regions with a click-through gap", () => {
  const regions = [
    { x: 33, y: 0, width: 454, height: 70 },
    { x: 145, y: 138, width: 230, height: 78 },
  ];
  assert.deepEqual(getDictationWindowShape(true, regions), regions);
  assert.equal(regions.some((region) => 110 >= region.y && 110 < region.y + region.height), false);
  const shapes = [];
  applyDictationWindowMouseMode({
    setShape: (shape) => shapes.push(shape),
    setIgnoreMouseEvents: () => undefined,
  }, { ignoreMouseEvents: false, expanded: true, region: regions, platform: "win32" });
  assert.deepEqual(shapes, [regions]);
});

test("visible region lists are bounded and rejected as a whole when any item is invalid", () => {
  const rect = { x: 10, y: 20, width: 30, height: 40 };
  assert.deepEqual(normalizeDictationRegions(rect), [rect], "older single-region callers remain supported");
  assert.deepEqual(normalizeDictationRegions([rect, { x: -5, y: -5, width: 15, height: 15 }]), [
    rect, { x: 0, y: 0, width: 10, height: 10 },
  ]);
  for (const regions of [[], [rect, null], [rect, { ...rect, width: Infinity }], Array(17).fill(rect)]) {
    assert.equal(normalizeDictationRegions(regions), null);
    assert.deepEqual(getDictationWindowShape(false, regions), getDictationWindowShape(false));
  }
});
