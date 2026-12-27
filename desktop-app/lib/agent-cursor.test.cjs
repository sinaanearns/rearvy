"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { createAgentCursor, IDLE_HIDE_MS, GLIDE_MS } = require("./agent-cursor.cjs");

function fakeElectron() {
  const windows = [];
  class FakeWindow {
    constructor(options) {
      this.options = options;
      this.destroyed = false;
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
    loadURL() { return Promise.resolve(); }
    showInactive() {}
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  }
  const display = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } };
  return { windows, BrowserWindow: FakeWindow, screen: { getDisplayNearestPoint: () => display } };
}

function fakeTimers() {
  let now = 0;
  let id = 0;
  const pending = new Map();
  return {
    setTimeoutFn: (fn, ms) => { id += 1; pending.set(id, { fn, at: now + ms }); return id; },
    clearTimeoutFn: (handle) => pending.delete(handle),
    advance: async (ms) => {
      now += ms;
      for (const [handle, entry] of [...pending]) {
        if (entry.at <= now) { pending.delete(handle); entry.fn(); }
      }
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

test("the cursor appears only when Maria moves, never ignores the mouse setting, and goes away when idle", async () => {
  const electron = fakeElectron();
  const timers = fakeTimers();
  const cursor = createAgentCursor({ ...electron, ...timers });
  assert.equal(cursor.isVisible(), false, "nothing is shown until she acts");

  const arrived = cursor.point({ x: 400, y: 300, click: true });
  await new Promise((resolve) => setImmediate(resolve));
  await timers.advance(GLIDE_MS);
  assert.equal(await arrived, true);
  assert.equal(cursor.isVisible(), true);
  assert.equal(electron.windows.length, 1);
  assert.equal(electron.windows[0].ignoreMouse, true, "it can never block a click");
  assert.equal(electron.windows[0].options.focusable, false);
  assert.match(electron.windows[0].scripts[0], /__move\(400,300,true\)/);

  const second = cursor.point({ x: 800, y: 500 });
  await new Promise((resolve) => setImmediate(resolve));
  await timers.advance(GLIDE_MS);
  await second;
  assert.equal(electron.windows.length, 1, "the same window glides on");

  await timers.advance(IDLE_HIDE_MS + GLIDE_MS + 10);
  assert.equal(cursor.isVisible(), false, "it disappears shortly after her last move");
  assert.equal(electron.windows[0].destroyed, true);
});

test("bad coordinates are ignored", async () => {
  const electron = fakeElectron();
  const cursor = createAgentCursor({ ...electron, ...fakeTimers() });
  assert.equal(await cursor.point({ x: NaN, y: 1 }), false);
  assert.equal(electron.windows.length, 0);
});
