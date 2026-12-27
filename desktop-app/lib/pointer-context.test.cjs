"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  capturePointerContext,
  computeCaptureSize,
  mapCursorToImage,
  pickScreenSource,
} = require("./pointer-context.cjs");

test("capture size is the physical size, capped on the longer edge", () => {
  assert.deepEqual(computeCaptureSize({ width: 1920, height: 1080 }, 1), { width: 1920, height: 1080 });
  assert.deepEqual(computeCaptureSize({ width: 1536, height: 864 }, 1.25), { width: 1920, height: 1080 });
  assert.deepEqual(computeCaptureSize({ width: 3840, height: 2160 }, 1), { width: 2560, height: 1440 });
  assert.deepEqual(computeCaptureSize({ width: 1080, height: 1920 }, 1, 960), { width: 540, height: 960 });
});

test("a bad scale factor is treated as 1", () => {
  assert.deepEqual(computeCaptureSize({ width: 800, height: 600 }, 0), { width: 800, height: 600 });
  assert.deepEqual(computeCaptureSize({ width: 800, height: 600 }, Number.NaN), { width: 800, height: 600 });
});

test("the cursor maps into the image and stays inside it", () => {
  const display = { x: 0, y: 0, width: 1536, height: 864 };
  const image = { width: 1920, height: 1080 };
  assert.deepEqual(mapCursorToImage({ x: 768, y: 432 }, display, image), { x: 960, y: 540 });
  assert.deepEqual(mapCursorToImage({ x: 0, y: 0 }, display, image), { x: 0, y: 0 });
  assert.deepEqual(mapCursorToImage({ x: 1536, y: 864 }, display, image), { x: 1919, y: 1079 });
});

test("a cursor on a second monitor is measured from that monitor's own origin", () => {
  const second = { x: 1920, y: -200, width: 2560, height: 1440 };
  assert.deepEqual(mapCursorToImage({ x: 1920 + 1280, y: -200 + 720 }, second, { width: 2560, height: 1440 }), {
    x: 1280,
    y: 720,
  });
});

test("the screen matching the cursor's display is chosen", () => {
  const sources = [
    { id: "window:1:0", display_id: "" },
    { id: "screen:0:0", display_id: "111" },
    { id: "screen:1:0", display_id: "222" },
  ];
  assert.equal(pickScreenSource(sources, 222).id, "screen:1:0");
  assert.equal(pickScreenSource(sources, 999).id, "screen:0:0", "falls back to the first screen");
  assert.equal(pickScreenSource([{ id: "window:1:0" }], 1), null);
  assert.equal(pickScreenSource(undefined, 1), null);
});

function fakeElectron({ thumbnail } = {}) {
  const requests = [];
  return {
    requests,
    screen: {
      getCursorScreenPoint: () => ({ x: 768, y: 432 }),
      getDisplayNearestPoint: () => ({
        id: 222,
        bounds: { x: 0, y: 0, width: 1536, height: 864 },
        size: { width: 1536, height: 864 },
        scaleFactor: 1.25,
      }),
    },
    desktopCapturer: {
      getSources: async (options) => {
        requests.push(options);
        return [{ id: "screen:1:0", display_id: "222", thumbnail }];
      },
    },
  };
}

const goodThumbnail = {
  isEmpty: () => false,
  getSize: () => ({ width: 1920, height: 1080 }),
  toJPEG: () => Buffer.from("jpegbytes"),
};

test("a capture returns a JPEG data URL, the cursor in image pixels and the capture time", async () => {
  const electron = fakeElectron({ thumbnail: goodThumbnail });
  const result = await capturePointerContext({ ...electron, now: () => Date.parse("2026-10-03T12:00:00Z") });
  assert.equal(result.screenshot, `data:image/jpeg;base64,${Buffer.from("jpegbytes").toString("base64")}`);
  assert.deepEqual(result.cursor, { x: 960, y: 540 });
  assert.deepEqual(result.image, { width: 1920, height: 1080 });
  assert.equal(result.capturedAt, "2026-10-03T12:00:00.000Z");
  assert.deepEqual(electron.requests[0].types, ["screen"], "windows are not captured, only the screen");
  assert.deepEqual(electron.requests[0].thumbnailSize, { width: 1920, height: 1080 });
});

test("an empty or missing capture returns null instead of an unusable image", async () => {
  for (const thumbnail of [
    undefined,
    { ...goodThumbnail, isEmpty: () => true },
    { ...goodThumbnail, toJPEG: () => Buffer.alloc(0) },
  ]) {
    assert.equal(await capturePointerContext(fakeElectron({ thumbnail })), null);
  }
});
