import assert from "node:assert/strict";
import test from "node:test";
import { describePointer, describePointerContext, getRingGeometry, screenshotToFile } from "./pointer-context";

test("the ring scales with the screenshot but never gets tiny", () => {
  assert.equal(getRingGeometry({ width: 1920, height: 1080 }, { x: 10, y: 10 }).radius, 38);
  assert.equal(getRingGeometry({ width: 2560, height: 1440 }, { x: 10, y: 10 }).radius, 50);
  assert.equal(getRingGeometry({ width: 320, height: 200 }, { x: 10, y: 10 }).radius, 18);
});

test("the ring centre is kept inside the picture", () => {
  const image = { width: 1920, height: 1080 };
  assert.deepEqual(
    { x: getRingGeometry(image, { x: -50, y: 5000 }).x, y: getRingGeometry(image, { x: -50, y: 5000 }).y },
    { x: 0, y: 1079 }
  );
  assert.equal(getRingGeometry(image, { x: 960, y: 540 }).x, 960);
});

test("the line is thick enough to see on a large screenshot", () => {
  assert.ok(getRingGeometry({ width: 3840, height: 2160 }, { x: 1, y: 1 }).lineWidth >= 3);
});

test("the description names where the cursor is and how to read the ring", () => {
  const text = describePointer({ width: 1920, height: 1080 }, { x: 1700, y: 100 });
  assert.match(text, /right top/);
  assert.match(text, /x=1700, y=100 of 1920x1080/);
  assert.match(text, /blue ring/);
  assert.match(describePointer({ width: 1920, height: 1080 }, { x: 960, y: 540 }), /centre middle/);
  assert.match(describePointer({ width: 1920, height: 1080 }, { x: 5, y: 1000 }), /left bottom/);
});

test("a screenshot data URL becomes a file and anything else does not", () => {
  const ok = screenshotToFile(
    { ok: true, screenshot: `data:image/jpeg;base64,${Buffer.from("abc").toString("base64")}`, cursor: { x: 1, y: 1 }, image: { width: 2, height: 2 }, capturedAt: "x" },
    "screen.jpg"
  );
  assert.equal(ok?.type, "image/jpeg");
  assert.equal(ok?.name, "screen.jpg");
  assert.equal(ok?.size, 3);

  const bad = screenshotToFile(
    { ok: true, screenshot: "not a data url", cursor: { x: 1, y: 1 }, image: { width: 2, height: 2 }, capturedAt: "x" },
    "screen.jpg"
  );
  assert.equal(bad, null);
});

test("a circle names its whole marked region rather than the endpoint ring", () => {
  const text = describePointerContext({
    ok: true, screenshot: "unused", capturedAt: "unused",
    image: { width: 1920, height: 1080 }, cursor: { x: 200, y: 300 },
    gesture: { points: [{ x: 200, y: 300 }, { x: 450, y: 150 }, { x: 700, y: 500 }, { x: 200, y: 300 }] },
  });
  assert.match(text, /spans x=200, y=150 to x=700, y=500/);
  assert.match(text, /item\(s\) inside the circled region/);
  assert.match(text, /endpoint, not the centre/);
});

test("an arrow carries source/destination coordinates in screenshot pixels", () => {
  const text = describePointerContext({
    ok: true, screenshot: "unused", capturedAt: "unused",
    image: { width: 1600, height: 1200 }, cursor: { x: 1200, y: 800 },
    gesture: { points: [{ x: 800, y: 600 }, { x: 1200, y: 800 }] },
  });
  assert.match(text, /starts at x=800, y=600 and ends at x=1200, y=800/);
  assert.match(text, /source and destination/);
});

test("invalid or out-of-image gesture points cannot describe a phantom target", () => {
  const context = {
    ok: true as const, screenshot: "unused", capturedAt: "unused",
    image: { width: 100, height: 100 }, cursor: { x: 50, y: 50 },
    gesture: { points: [{ x: Number.NaN, y: 20 }, { x: -1, y: 5 }, { x: 1000, y: 1000 }, { x: 50, y: 50 }] },
  };
  assert.equal(describePointerContext(context), describePointer(context.image, context.cursor));
});
