"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { ASK_HOLD_START_MS, createAskShortcutController } = require("./ask-shortcut.cjs");

const CTRL_ALT = { ctrlKey: true, altKey: true, metaKey: false };
const ALT_ONLY = { ctrlKey: false, altKey: true, metaKey: false };

function setup({ blocked = false } = {}) {
  const log = [];
  let now = 0;
  let nextId = 1;
  let queue = [];
  const controller = createAskShortcutController({
    isBlocked: () => blocked,
    onStart: () => log.push("start"),
    onStop: (info) => log.push(info.cancelled ? "cancel" : "stop"),
    onAbort: () => log.push("abort"),
    setTimeoutFn: (fn, ms) => { const id = nextId++; queue.push({ id, at: now + ms, fn }); return id; },
    clearTimeoutFn: (id) => { queue = queue.filter((entry) => entry.id !== id); },
  });
  return {
    controller,
    log,
    advance(ms) {
      const until = now + ms;
      for (;;) {
        const due = queue.filter((entry) => entry.at <= until).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        queue = queue.filter((entry) => entry.id !== due.id);
        now = due.at;
        due.fn();
      }
      now = until;
    },
  };
}

test("holding Ctrl + Alt starts after the hold delay and releasing stops", () => {
  const { controller, log, advance } = setup();
  controller.handleKeyDown(CTRL_ALT);
  advance(ASK_HOLD_START_MS - 10);
  assert.deepEqual(log, [], "nothing starts before the hold delay");
  advance(20);
  assert.deepEqual(log, ["start"]);
  assert.equal(controller.isHolding(), true);
  controller.handleKeyUp(ALT_ONLY);
  assert.deepEqual(log, ["start", "stop"]);
  assert.equal(controller.isHolding(), false);
});

test("a quick tap never starts and is reported as an abort", () => {
  const { controller, log, advance } = setup();
  controller.handleKeyDown(CTRL_ALT);
  advance(100);
  controller.handleKeyUp(ALT_ONLY);
  advance(1_000);
  assert.deepEqual(log, ["abort"]);
});

test("any other key during the hold cancels it, before or after it started", () => {
  const early = setup();
  early.controller.handleKeyDown(CTRL_ALT);
  early.controller.handleKeyDown({ ...CTRL_ALT, keycode: 30 });
  early.advance(1_000);
  early.controller.handleKeyUp(ALT_ONLY);
  assert.deepEqual(early.log, ["abort"], "an AltGr-style character press never starts");

  const late = setup();
  late.controller.handleKeyDown(CTRL_ALT);
  late.advance(ASK_HOLD_START_MS + 10);
  late.controller.handleKeyDown({ ...CTRL_ALT, keycode: 203 });
  assert.deepEqual(late.log, ["start", "cancel"]);
  late.controller.handleKeyUp(ALT_ONLY);
  assert.deepEqual(late.log, ["start", "cancel", "abort"], "releasing afterwards does not stop twice");
});

test("pressing another modifier is not a cancelling key", () => {
  const { controller, log, advance } = setup();
  controller.handleKeyDown(CTRL_ALT);
  controller.handleKeyDown({ ...CTRL_ALT, keycode: 42 });
  advance(ASK_HOLD_START_MS + 10);
  assert.deepEqual(log, ["start"]);
});

test("adding Win turns it into the dictation chord and ends the hold", () => {
  const { controller, log, advance } = setup();
  controller.handleKeyDown(CTRL_ALT);
  advance(ASK_HOLD_START_MS + 10);
  controller.handleKeyDown({ ctrlKey: true, altKey: true, metaKey: true });
  assert.deepEqual(log, ["start", "stop"]);
});

test("it never starts while dictation or another recording is busy", () => {
  const { controller, log, advance } = setup({ blocked: true });
  controller.handleKeyDown(CTRL_ALT);
  advance(ASK_HOLD_START_MS + 10);
  controller.handleKeyUp(ALT_ONLY);
  assert.deepEqual(log, ["abort"]);
});

test("a hold can repeat, and reset drops a hold silently", () => {
  const { controller, log, advance } = setup();
  for (let i = 0; i < 2; i += 1) {
    controller.handleKeyDown(CTRL_ALT);
    advance(ASK_HOLD_START_MS + 10);
    controller.handleKeyUp(ALT_ONLY);
  }
  assert.deepEqual(log, ["start", "stop", "start", "stop"]);
  controller.handleKeyDown(CTRL_ALT);
  advance(ASK_HOLD_START_MS + 10);
  controller.reset();
  controller.handleKeyUp(ALT_ONLY);
  assert.deepEqual(log.slice(4), ["start"], "reset forgets the hold without calling stop");
});
