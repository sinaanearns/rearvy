"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  CLICK_ADVANCE_MS,
  CLICK_RADIUS,
  CLICK_WAIT_MS,
  MAX_SESSION_MS,
  MAX_TARGETS,
  buildGuideHtml,
  createPointerGuide,
  planTimeline,
  sanitizeTargets,
  toLocalPoint,
} = require("./pointer-guide.cjs");

function fakeElectron({ cursor = { x: 100, y: 100 }, displays } = {}) {
  const windows = [];
  class FakeWindow {
    constructor(options) {
      this.options = options;
      this.destroyed = false;
      this.url = null;
      this.ignoreMouse = null;
      this.scripts = [];
      this.webContents = {
        setWindowOpenHandler() {},
        on() {},
        executeJavaScript: async (code) => { this.scripts.push(code); },
      };
      windows.push(this);
    }
    setIgnoreMouseEvents(value) { this.ignoreMouse = value; }
    setAlwaysOnTop() {}
    once() {}
    showInactive() {}
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
    async loadURL(url) { this.url = url; }
  }
  const all = displays || [
    { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
    { id: 2, bounds: { x: 1920, y: -100, width: 2560, height: 1440 } },
  ];
  return {
    windows,
    BrowserWindow: FakeWindow,
    screen: {
      getCursorScreenPoint: () => cursor,
      getAllDisplays: () => all,
      getDisplayNearestPoint: (point) =>
        all.find((d) => point.x >= d.bounds.x && point.x < d.bounds.x + d.bounds.width) || all[0],
    },
  };
}

/** A manual clock so walkthroughs can be stepped without waiting. */
function fakeClock() {
  let now = 0;
  let nextId = 1;
  let queue = [];
  return {
    setTimeoutFn: (fn, ms) => { const id = nextId++; queue.push({ id, at: now + ms, fn }); return id; },
    clearTimeoutFn: (id) => { queue = queue.filter((entry) => entry.id !== id); },
    async advance(ms) {
      // Let a pending page load settle before time moves.
      for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
      const until = now + ms;
      for (;;) {
        const due = queue.filter((entry) => entry.at <= until).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        queue = queue.filter((entry) => entry.id !== due.id);
        now = due.at;
        due.fn();
        await Promise.resolve();
        await Promise.resolve();
      }
      now = until;
    },
  };
}

test("targets are validated, bounded and stripped of control characters", () => {
  const targets = sanitizeTargets([
    { x: 0.5, y: 0.25, label: "  Save\u0007   button  " },
    { x: 2, y: 0.1, label: "off screen" },
    { x: "0.1", y: 0.1, label: "string" },
    null,
    { x: 0.1, y: 0.9, waitForClick: true },
    ...Array.from({ length: 12 }, (_, index) => ({ x: 0.01 * index, y: 0.5, label: `s${index}` })),
  ]);
  assert.equal(targets.length, MAX_TARGETS);
  assert.deepEqual(targets[0], { x: 0.5, y: 0.25, label: "Save button", waitForClick: false, shapes: [] });
  assert.equal(targets[1].label, "");
  assert.equal(targets[1].waitForClick, true);
  assert.deepEqual(sanitizeTargets("nope"), []);
});

test("pixel targets allow window-local DIPs but fractions do not", () => {
  assert.deepEqual(sanitizeTargets([{ x: 300, y: 20, label: "Notch" }]), []);
  assert.equal(sanitizeTargets([{ x: 300, y: 20, label: "Notch" }], { pixels: true }).length, 1);
  assert.deepEqual(sanitizeTargets([{ x: 9000, y: 20 }], { pixels: true }), []);
});

test("fractions land inside the display window", () => {
  const bounds = { x: 1920, y: -100, width: 2560, height: 1440 };
  assert.deepEqual(toLocalPoint({ x: 0, y: 0 }, bounds), { x: 0, y: 0 });
  assert.deepEqual(toLocalPoint({ x: 1, y: 1 }, bounds), { x: 2559, y: 1439 });
});

test("the timeline gives longer captions more time, allows for click waits and never exceeds the cap", () => {
  const short = planTimeline([{ x: 0, y: 0, label: "A", waitForClick: false }]);
  const long = planTimeline([{ x: 0, y: 0, label: "x".repeat(60), waitForClick: false }]);
  assert.ok(long.totalMs > short.totalMs);
  const clicking = planTimeline([{ x: 0, y: 0, label: "A", waitForClick: true }]);
  assert.ok(clicking.totalMs > short.totalMs + 20_000);
  const many = planTimeline(Array.from({ length: 6 }, () => ({ x: 0, y: 0, label: "x", waitForClick: true })));
  assert.ok(many.totalMs <= MAX_SESSION_MS);
});

test("model text can never break out of the page markup", () => {
  const html = buildGuideHtml({
    start: { x: 0, y: 0 },
    points: [{ x: 5, y: 5 }],
    labels: ["</script><img src=x onerror=alert(1)>"],
    clicks: [false],
  });
  assert.ok(!html.includes("</script><img"));
  assert.ok(html.includes("\\u003c/script"));
});

test("a walkthrough opens a click-through window on the captured display and removes itself", async () => {
  const electron = fakeElectron({ cursor: { x: 300, y: 200 } });
  const clock = fakeClock();
  const guide = createPointerGuide({ ...electron, ...clock });
  assert.equal(guide.show({ targets: [{ x: 0.5, y: 0.5, label: "Export" }], displayId: 2 }), true);
  const [window] = electron.windows;
  assert.deepEqual(
    { x: window.options.x, y: window.options.y, width: window.options.width, height: window.options.height },
    { x: 1920, y: -100, width: 2560, height: 1440 },
    "uses the display that was captured, not the one under the cursor",
  );
  assert.equal(window.ignoreMouse, true);
  assert.equal(window.options.focusable, false);
  assert.ok(window.url.startsWith("data:text/html"));
  await clock.advance(10);
  assert.ok(window.scripts.includes("window.__start()"));
  await clock.advance(400);
  assert.ok(window.scripts.includes("window.__go(0)"));
  await clock.advance(10_000);
  assert.ok(window.scripts.includes("window.__end()"));
  await clock.advance(2_000);
  assert.equal(guide.isVisible(), false, "the window removes itself when the walkthrough ends");
});

test("a click step waits for a real click on the target, then moves on", async () => {
  const electron = fakeElectron();
  const clock = fakeClock();
  const guide = createPointerGuide({ ...electron, ...clock });
  guide.show({
    targets: [
      { x: 0.5, y: 0.5, label: "Open menu", waitForClick: true },
      { x: 0.2, y: 0.2, label: "Pick Export" },
    ],
    displayId: 1,
  });
  const [window] = electron.windows;
  await clock.advance(400);
  assert.ok(window.scripts.includes("window.__go(0)"));
  assert.equal(guide.isAwaitingClick(), true);

  await clock.advance(5_000);
  assert.ok(!window.scripts.includes("window.__go(1)"), "does not advance on a timer");

  const target = { x: Math.round(0.5 * 1919), y: Math.round(0.5 * 1079) };
  assert.equal(guide.notifyClick({ x: target.x + CLICK_RADIUS + 50, y: target.y }), false, "a click elsewhere is ignored");
  assert.equal(guide.isAwaitingClick(), true);
  assert.equal(guide.notifyClick({ x: target.x + 20, y: target.y - 10 }), true);
  assert.equal(guide.isAwaitingClick(), false);
  await clock.advance(CLICK_ADVANCE_MS + 50);
  assert.ok(window.scripts.includes("window.__go(1)"));
});

test("an unanswered click step ends the walkthrough instead of waiting forever", async () => {
  const electron = fakeElectron();
  const clock = fakeClock();
  const guide = createPointerGuide({ ...electron, ...clock });
  guide.show({ targets: [{ x: 0.5, y: 0.5, label: "Click me", waitForClick: true }], displayId: 1 });
  await clock.advance(400);
  assert.equal(guide.isVisible(), true);
  await clock.advance(CLICK_WAIT_MS + 2_000);
  assert.equal(guide.isVisible(), false);
});

test("pixel targets from the notch tour land relative to the window origin", async () => {
  const electron = fakeElectron({ cursor: { x: 50, y: 50 } });
  const clock = fakeClock();
  const guide = createPointerGuide({ ...electron, ...clock });
  assert.equal(guide.show({ targets: [{ x: 260, y: 28, label: "My notch" }], origin: { x: 700, y: 0 } }), true);
  const [window] = electron.windows;
  assert.equal(window.options.x, 0, "covers the display holding the notch");
  assert.ok(decodeURIComponent(window.url).includes('"x":960'));
});

test("hide stops everything and a stale click does nothing", async () => {
  const electron = fakeElectron();
  const clock = fakeClock();
  const guide = createPointerGuide({ ...electron, ...clock });
  guide.show({ targets: [{ x: 0.5, y: 0.5, label: "Click", waitForClick: true }], displayId: 1 });
  await clock.advance(400);
  guide.hide();
  assert.equal(guide.isVisible(), false);
  assert.equal(guide.notifyClick({ x: 960, y: 540 }), false);
});

test("invalid targets show nothing and a new walkthrough replaces the old one", () => {
  const electron = fakeElectron();
  const guide = createPointerGuide({ ...electron, setTimeoutFn: () => 1, clearTimeoutFn: () => {} });
  assert.equal(guide.show({ targets: [{ x: 9, y: 9 }], displayId: 1 }), false);
  assert.equal(electron.windows.length, 0);
  guide.show({ targets: [{ x: 0.1, y: 0.1, label: "One" }], displayId: 1 });
  guide.show({ targets: [{ x: 0.2, y: 0.2, label: "Two" }], displayId: 1 });
  assert.equal(electron.windows.length, 2);
  assert.equal(electron.windows[0].destroyed, true);
  assert.equal(electron.windows[1].destroyed, false);
  guide.hide();
  assert.equal(guide.isVisible(), false);
});

test("shapes are validated: known kinds, fractions only, plain labels, bounded", () => {
  const { sanitizeShape, toLocalShape } = require("./pointer-guide.cjs");
  assert.deepEqual(sanitizeShape({ kind: "box", x: 0.1, y: 0.2, w: 0.3, h: 0.1, label: " Clips\u0007 " }), { kind: "box", x: 0.1, y: 0.2, w: 0.3, h: 0.1, label: "Clips" });
  assert.equal(sanitizeShape({ kind: "box", x: 0.1, y: 0.2, w: 0, h: 0.1 }), null, "an empty box is dropped");
  assert.equal(sanitizeShape({ kind: "arrow", x1: 0, y1: 0, x2: 2, y2: 0 }), null, "off-screen is dropped");
  assert.equal(sanitizeShape({ kind: "note", x: 0.1, y: 0.1, label: "" }), null, "a note needs text");
  assert.equal(sanitizeShape({ kind: "script", x: 0, y: 0 }), null, "unknown kinds are dropped");
  assert.equal(sanitizeShape("box"), null);

  const targets = sanitizeTargets([
    { x: 0.5, y: 0.5, label: "Step", shapes: Array.from({ length: 20 }, () => ({ kind: "circle", x: 0.2, y: 0.2, r: 0.05 })) },
    { x: 0.1, y: 0.1, label: "Next", shapes: Array.from({ length: 20 }, () => ({ kind: "circle", x: 0.2, y: 0.2, r: 0.05 })) },
    { x: 0.2, y: 0.2, label: "Last", shapes: Array.from({ length: 20 }, () => ({ kind: "circle", x: 0.2, y: 0.2, r: 0.05 })) },
    { x: 0.3, y: 0.3, label: "Over", shapes: Array.from({ length: 20 }, () => ({ kind: "circle", x: 0.2, y: 0.2, r: 0.05 })) },
  ]);
  assert.equal(targets[0].shapes.length, 12, "at most twelve per step");
  assert.equal(targets.reduce((sum, target) => sum + target.shapes.length, 0), 40, "at most 40 overall");
  assert.deepEqual(sanitizeTargets([{ x: 300, y: 20, label: "Notch", shapes: [{ kind: "circle", x: 0.2, y: 0.2, r: 0.05 }] }], { pixels: true })[0].shapes, [], "the notch tour draws no shapes");

  const bounds = { x: 0, y: 0, width: 1000, height: 500 };
  assert.deepEqual(toLocalShape({ kind: "box", x: 0.1, y: 0.2, w: 0.3, h: 0.1, label: "A" }, bounds), { kind: "box", x: 100, y: 100, w: 300, h: 50, label: "A" });
  assert.equal(toLocalShape({ kind: "circle", x: 0.5, y: 0.5, r: 0.05, label: "" }, bounds).r, 50, "the radius scales with the width");
});

test("the page script parses, draws shapes, and shape labels cannot break out of the markup", () => {
  const html = buildGuideHtml({
    start: { x: 1, y: 1 },
    points: [{ x: 10, y: 10 }],
    labels: ["Step"],
    clicks: [false],
    shapes: [[{ kind: "note", x: 5, y: 5, label: "</script><img src=x onerror=alert(1)>" }, { kind: "arrow", x1: 1, y1: 1, x2: 50, y2: 50, label: "flow" }]],
  });
  assert.ok(!html.includes("</script><img"));
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  new Function(scripts[0][1]);
  assert.ok(html.includes("draw(g,s)"));
});

test("a step with drawings stays up longer than a plain one, within the cap", () => {
  const plain = planTimeline([{ x: 0, y: 0, label: "Step", waitForClick: false, shapes: [] }]);
  const drawn = planTimeline([{ x: 0, y: 0, label: "Step", waitForClick: false, shapes: [{ kind: "note", label: "x".repeat(80) }] }]);
  assert.ok(drawn.totalMs > plain.totalMs);
  const eight = planTimeline(Array.from({ length: 8 }, () => ({ x: 0, y: 0, label: "x".repeat(60), waitForClick: false, shapes: [{ kind: "note", label: "y".repeat(80) }] })));
  assert.ok(eight.totalMs <= MAX_SESSION_MS);
});

test("a diagram node is validated, scaled, and the diagram stays up with a close hint", () => {
  const { sanitizeShape, toLocalShape, buildGuideHtml, DIAGRAM_HOLD_MS } = require("./pointer-guide.cjs");
  assert.deepEqual(
    sanitizeShape({ kind: "node", x: 0.1, y: 0.2, w: 0.2, h: 0.1, label: " Clips\u0007 ", detail: "raw footage" }),
    { kind: "node", x: 0.1, y: 0.2, w: 0.2, h: 0.1, label: "Clips", detail: "raw footage" },
  );
  assert.equal(sanitizeShape({ kind: "node", x: 0.1, y: 0.2, w: 0.2, h: 0.1, label: "" }), null, "a node needs a label");
  assert.equal(sanitizeShape({ kind: "node", x: 0.1, y: 0.2, w: 0, h: 0.1, label: "A" }), null);
  const local = toLocalShape({ kind: "node", x: 0.1, y: 0.2, w: 0.3, h: 0.1, label: "A", detail: "b" }, { x: 0, y: 0, width: 1000, height: 500 });
  assert.deepEqual(local, { kind: "node", x: 100, y: 100, w: 300, h: 50, label: "A", detail: "b" });
  const html = buildGuideHtml({ start: { x: 1, y: 1 }, points: [{ x: 5, y: 5 }], labels: [""], shapes: [[local]], diagram: true });
  assert.match(html, /Esc to close/);
  assert.match(html, /"diagram":true/);
  assert.ok(DIAGRAM_HOLD_MS >= 60_000);
});

test("a node keeps a known shape and tone and drops unknown ones", () => {
  const { sanitizeShape } = require("./pointer-guide.cjs");
  const base = { kind: "node", x: 0.1, y: 0.1, w: 0.2, h: 0.1, label: "Atrium" };
  assert.deepEqual(sanitizeShape({ ...base, shape: "ellipse", tone: "red" }), { ...base, detail: "", shape: "ellipse", tone: "red" });
  assert.deepEqual(sanitizeShape({ ...base, shape: "star", tone: "<script>" }), { ...base, detail: "" });
});

test("art paths are accepted only when they are plain path data", () => {
  const { sanitizeShape } = require("./pointer-guide.cjs");
  const base = { kind: "art", x: 0.1, y: 0.1, w: 0.4, h: 0.4, label: "Heart" };
  assert.equal(sanitizeShape({ ...base, d: "M50 92 C22 70 4 50 4 30 Z" }).kind, "art");
  assert.equal(sanitizeShape({ ...base, d: "M0 0 <script>alert(1)</script>" }), null);
  assert.equal(sanitizeShape({ ...base, d: "M0 0 url(javascript:x)" }), null);
  assert.equal(sanitizeShape({ ...base, d: "M0 0 ".repeat(400) }), null, "too long");
  assert.equal(sanitizeShape({ ...base, d: "" }), null);
});

test("colours, polygons, curves, highlights and underlines are validated and scaled", () => {
  const { sanitizeShape, toLocalShape, buildGuideHtml } = require("./pointer-guide.cjs");
  const poly = sanitizeShape({ kind: "poly", points: [[0.1, 0.1], [0.3, 0.1], [0.2, 0.3]], label: "T", color: "green" });
  assert.equal(poly.color, "green");
  assert.equal(sanitizeShape({ kind: "poly", points: [[0.1, 0.1], [0.3, 0.1]], label: "T" }), null, "needs three points");
  assert.equal(sanitizeShape({ kind: "poly", points: [[0.1, 0.1], [0.3, 2], [0.2, 0.3]], label: "T" }), null, "off-screen");
  assert.equal(sanitizeShape({ kind: "box", x: 0.1, y: 0.1, w: 0.1, h: 0.1, color: "javascript:alert(1)" }).color, undefined, "unknown colours are dropped");
  assert.equal(sanitizeShape({ kind: "curve", x1: 0, y1: 0, cx: 0.5, cy: 0.5, x2: 1, y2: 1, label: "" }).kind, "curve");
  assert.equal(sanitizeShape({ kind: "highlight", x: 0.1, y: 0.1, w: 0.2, h: 0.05, label: "" }).kind, "highlight");
  assert.equal(sanitizeShape({ kind: "underline", x1: 0.1, y1: 0.1, x2: 0.4, y2: 0.1, label: "" }).kind, "underline");
  const bounds = { x: 0, y: 0, width: 1000, height: 500 };
  const local = toLocalShape(poly, bounds);
  assert.equal(local.color, "green");
  assert.deepEqual(local.points[0], [100, 50]);
  const html = buildGuideHtml({ start: { x: 1, y: 1 }, points: [{ x: 5, y: 5 }], labels: [""], shapes: [[local, toLocalShape(sanitizeShape({ kind: "curve", x1: 0, y1: 0, cx: 0.5, cy: 0.5, x2: 1, y2: 1, label: "" }), bounds)]] });
  assert.match(html, /"yellow":"#facc15"/);
});

test("an ink path is validated and drawn with a glow and a readable coloured label", () => {
  const { sanitizeShape, toLocalShape, buildGuideHtml } = require("./pointer-guide.cjs");
  const path = sanitizeShape({ kind: "path", points: [[0.1, 0.1], [0.2, 0.05], [0.3, 0.2]], label: "water attack", color: "green" });
  assert.equal(path.kind, "path");
  assert.equal(sanitizeShape({ kind: "path", points: [[0.1, 0.1]], label: "" }), null, "needs two points");
  assert.equal(sanitizeShape({ kind: "path", points: Array.from({ length: 13 }, () => [0.1, 0.1]), label: "" }), null, "at most twelve");
  assert.equal(sanitizeShape({ kind: "path", points: [[0.1, 0.1], [2, 0.1]], label: "" }), null, "off-screen");
  const local = toLocalShape(path, { x: 0, y: 0, width: 1000, height: 500 });
  assert.deepEqual(local.points[0], [100, 50]);
  const html = buildGuideHtml({ start: { x: 1, y: 1 }, points: [{ x: 5, y: 5 }], labels: [""], shapes: [[local]] });
  assert.match(html, /"green":"#16a34a"/, "label pills use a deeper tone");
  assert.match(html, /drop-shadow\(0 0 6px var\(--c\)\)/, "coloured ink glows");
  assert.match(html, /#layer \.col \.pilltext\{fill:#fff\}/, "pill text is white");
});

test("the panel behind a diagram is sized from every kind of shape, including elbow paths", () => {
  const { boundsOfShapes, buildGuideHtml } = require("./pointer-guide.cjs");
  const box = boundsOfShapes([[
    { kind: "node", x: 100, y: 200, w: 300, h: 100 },
    { kind: "path", points: [[400, 250], [500, 250], [500, 600], [700, 600]] },
    { kind: "arrow", x1: 10, y1: 20, x2: 30, y2: 40 },
    { kind: "curve", x1: 0, y1: 0, cx: 900, cy: 50, x2: 20, y2: 20 },
    { kind: "circle", x: 50, y: 800, r: 40 },
    { kind: "note", x: 120, y: 90 },
  ]]);
  assert.deepEqual(box, { x0: 0, y0: 0, x1: 900, y1: 840 });
  for (const value of Object.values(box)) assert.ok(Number.isFinite(value), "never NaN");
  const html = buildGuideHtml({ start: { x: 1, y: 1 }, points: [{ x: 5, y: 5 }], labels: [""], shapes: [[{ kind: "path", points: [[1, 1], [2, 2]], label: "" }]], diagram: true });
  assert.match(html, /function boundsOfShapes/, "the overlay page carries the same function");
});

test("every node shape is accepted, drawn by its own element, and the backdrop is optional", () => {
  const { sanitizeShape, buildGuideHtml } = require("./pointer-guide.cjs");
  for (const shape of ["box", "ellipse", "pill", "diamond", "hexagon", "cylinder", "cloud", "document"]) {
    assert.equal(sanitizeShape({ kind: "node", x: 0.1, y: 0.1, w: 0.2, h: 0.1, label: "A", shape }).shape, shape, shape);
  }
  assert.equal(sanitizeShape({ kind: "node", x: 0.1, y: 0.1, w: 0.2, h: 0.1, label: "A", shape: "star" }).shape, undefined);
  const base = { start: { x: 1, y: 1 }, points: [{ x: 5, y: 5 }], labels: [""], shapes: [[{ kind: "node", x: 10, y: 10, w: 200, h: 80, label: "A", shape: "diamond" }]], diagram: true };
  const bare = buildGuideHtml(base);
  assert.match(bare, /"backdrop":false/, "no panel by default");
  assert.match(bare, /Esc to close/, "still says how to close it");
  assert.match(buildGuideHtml({ ...base, backdrop: true }), /"backdrop":true/);
  for (const piece of ["sh===\"diamond\"", "sh===\"cylinder\"", "sh===\"cloud\"", "sh===\"hexagon\"", "sh===\"document\"", "sh===\"pill\""]) {
    assert.ok(bare.includes(piece), `the page draws ${piece}`);
  }
});
