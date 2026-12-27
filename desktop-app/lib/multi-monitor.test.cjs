const assert = require("node:assert/strict");
const test = require("node:test");

const {
  capturedPixelToGlobalPoint,
  captureRegionForDisplay,
  clampBoundsToDisplay,
  clampPointToDisplay,
  describeDisplays,
  displayForBounds,
  displayForPoint,
  displayPointToGlobal,
  globalPointToDisplay,
  resolveTargetDisplay,
  summarizeDisplays,
} = require("./multi-monitor.cjs");

/**
 * A laptop with an external 4K monitor placed to its LEFT, which is the layout
 * that breaks naive coordinate math: the secondary display has negative x.
 */
const RAW_DISPLAYS = [
  {
    id: 1,
    label: "Built-in Display",
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 30, width: 1920, height: 1010 },
    scaleFactor: 1,
    internal: true,
  },
  {
    id: 2,
    label: "DELL U2723QE",
    bounds: { x: -2560, y: -200, width: 2560, height: 1440 },
    workArea: { x: -2560, y: -200, width: 2560, height: 1440 },
    scaleFactor: 2,
    internal: false,
  },
];

const DISPLAYS = describeDisplays(RAW_DISPLAYS);

test("displays normalize and exactly one is primary", () => {
  assert.equal(DISPLAYS.length, 2);
  assert.equal(DISPLAYS.filter((display) => display.primary).length, 1);
  assert.equal(DISPLAYS[0].primary, true);
  assert.equal(DISPLAYS[1].label, "DELL U2723QE");
  assert.equal(DISPLAYS[1].scaleFactor, 2);
});

test("a caller can name the primary display explicitly", () => {
  const displays = describeDisplays(RAW_DISPLAYS, { primaryDisplayId: 2 });
  assert.equal(displays[1].primary, true);
  assert.equal(displays[0].primary, false);
});

test("malformed display input degrades instead of throwing", () => {
  assert.deepEqual(describeDisplays(null), []);
  const [display] = describeDisplays([{ bounds: { width: "x" } }]);
  assert.deepEqual(display.bounds, { x: 0, y: 0, width: 1, height: 1 });
  assert.equal(display.label, "Display 1");
  assert.equal(display.primary, true);
});

test("a point resolves to the display it actually sits on", () => {
  assert.equal(displayForPoint(DISPLAYS, { x: 100, y: 100 }).id, 1);
  assert.equal(displayForPoint(DISPLAYS, { x: -1000, y: 300 }).id, 2);
});

test("a point in the gap between monitors resolves to the nearest display", () => {
  const orphan = displayForPoint(DISPLAYS, { x: -3000, y: 5000 });
  assert.equal(orphan.id, 2);
});

test("a window resolves to the display holding most of its area", () => {
  assert.equal(
    displayForBounds(DISPLAYS, { x: -900, y: 100, width: 800, height: 600 }).id,
    2
  );
  assert.equal(
    displayForBounds(DISPLAYS, { x: 200, y: 100, width: 800, height: 600 }).id,
    1
  );
  // Straddling the seam: the larger share wins.
  assert.equal(
    displayForBounds(DISPLAYS, { x: -200, y: 100, width: 800, height: 600 }).id,
    1
  );
});

test("selectors resolve the way a person would mean them", () => {
  assert.equal(resolveTargetDisplay(DISPLAYS, "primary").id, 1);
  assert.equal(resolveTargetDisplay(DISPLAYS, "internal").id, 1);
  assert.equal(resolveTargetDisplay(DISPLAYS, "external").id, 2);
  assert.equal(resolveTargetDisplay(DISPLAYS, "dell").id, 2);
  assert.equal(resolveTargetDisplay(DISPLAYS, 2).id, 2);
  assert.equal(resolveTargetDisplay(DISPLAYS, "2").id, 2);
  assert.equal(resolveTargetDisplay(DISPLAYS, { x: -100, y: 0 }).id, 2);
  assert.equal(
    resolveTargetDisplay(DISPLAYS, { x: -900, y: 100, width: 800, height: 600 }).id,
    2
  );
  assert.equal(resolveTargetDisplay(DISPLAYS, { displayId: 2 }).id, 2);
});

test("an unknown selector falls back to primary rather than an arbitrary screen", () => {
  assert.equal(resolveTargetDisplay(DISPLAYS, "projector").id, 1);
  assert.equal(resolveTargetDisplay(DISPLAYS, undefined).id, 1);
  assert.equal(resolveTargetDisplay(DISPLAYS, "").id, 1);
  assert.equal(resolveTargetDisplay([], "primary"), null);
});

test("display-relative and global points convert back and forth", () => {
  const external = DISPLAYS[1];
  const global = displayPointToGlobal(external, { x: 100, y: 50 });
  assert.deepEqual(global, { x: -2460, y: -150 });
  assert.deepEqual(globalPointToDisplay(external, global), { x: 100, y: 50 });
});

test("a point is clamped onto its target display", () => {
  const external = DISPLAYS[1];
  assert.deepEqual(clampPointToDisplay(external, { x: 5000, y: 5000 }), {
    x: -1,
    y: 1239,
  });
  assert.deepEqual(clampPointToDisplay(external, { x: -9999, y: -9999 }), {
    x: -2560,
    y: -200,
  });
  // A coordinate meant for the other monitor cannot leak onto this one.
  assert.deepEqual(clampPointToDisplay(external, { x: 400, y: 400 }), {
    x: -1,
    y: 400,
  });
});

test("window bounds are fitted into the target display's work area", () => {
  assert.deepEqual(
    clampBoundsToDisplay(DISPLAYS[0], { x: 1800, y: 1000, width: 600, height: 400 }),
    { x: 1320, y: 640, width: 600, height: 400 }
  );
  assert.deepEqual(
    clampBoundsToDisplay(DISPLAYS[0], { x: 0, y: 0, width: 5000, height: 5000 }),
    { x: 0, y: 30, width: 1920, height: 1010 }
  );
  // Bounds sitting past the external monitor's right edge slide back inside it
  // rather than snapping to its origin.
  assert.deepEqual(
    clampBoundsToDisplay(DISPLAYS[1], { x: 0, y: 0, width: 400, height: 300 }),
    { x: -400, y: 0, width: 400, height: 300 }
  );
  assert.deepEqual(
    clampBoundsToDisplay(DISPLAYS[1], { x: -9999, y: -9999, width: 400, height: 300 }),
    { x: -2560, y: -200, width: 400, height: 300 }
  );
});

test("a capture region reports both logical and pixel dimensions", () => {
  assert.deepEqual(captureRegionForDisplay(DISPLAYS[1]), {
    x: -2560,
    y: -200,
    width: 2560,
    height: 1440,
    scaleFactor: 2,
    pixelWidth: 5120,
    pixelHeight: 2880,
  });
});

test("a pixel seen in a HiDPI capture maps back to the right global point", () => {
  const external = DISPLAYS[1];
  // Centre of the captured 5120x2880 image is the centre of that monitor.
  assert.deepEqual(
    capturedPixelToGlobalPoint(external, { x: 2560, y: 1440 }, {
      width: 5120,
      height: 2880,
    }),
    { x: -1280, y: 520 }
  );
  // A downscaled screenshot still maps correctly.
  assert.deepEqual(
    capturedPixelToGlobalPoint(external, { x: 640, y: 360 }, {
      width: 1280,
      height: 720,
    }),
    { x: -1280, y: 520 }
  );
});

test("a captured pixel outside the image cannot click another monitor", () => {
  const point = capturedPixelToGlobalPoint(
    DISPLAYS[1],
    { x: 999999, y: 999999 },
    { width: 5120, height: 2880 }
  );
  assert.equal(displayForPoint(DISPLAYS, point).id, 2);
});

test("the layout summary is compact and complete", () => {
  const summary = summarizeDisplays(DISPLAYS);
  assert.deepEqual(summary[1], {
    id: 2,
    index: 1,
    label: "DELL U2723QE",
    primary: false,
    internal: false,
    width: 2560,
    height: 1440,
    scaleFactor: 2,
    position: { x: -2560, y: -200 },
  });
  assert.deepEqual(summarizeDisplays(null), []);
});
