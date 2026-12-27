"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  DICTATION_HOLD_TO_TALK_MS,
  createDictationShortcutController,
  createModifierChordDetector,
  createModifierReleaseTracker,
} = require("./dictation-shortcut.cjs");

const CHORD_DOWN = { ctrlKey: true, metaKey: true };
const CTRL_ONLY = { ctrlKey: true, metaKey: false };
const NO_MODIFIERS = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };

function createClock(start = 1_000) {
  let current = start;
  return {
    now: () => current,
    advance: (ms) => {
      current += ms;
    },
  };
}

function createDictationState() {
  const state = { active: false, busy: false, calls: [] };
  return {
    state,
    isActive: () => state.active,
    isBusy: () => state.busy,
    setActive: (active) => {
      state.calls.push(active);
      if (active && state.busy) return false;
      state.active = active;
      return true;
    },
  };
}

test("modifier-only dictation chord fires once until either modifier is released", () => {
  let calls = 0;
  const detector = createModifierChordDetector(() => calls++);

  assert.equal(detector.handleKeyDown(CTRL_ONLY), false);
  assert.equal(detector.handleKeyDown(CHORD_DOWN), true);
  assert.equal(detector.handleKeyDown(CHORD_DOWN), false);
  detector.handleKeyUp({ ctrlKey: false, metaKey: true });
  assert.equal(detector.handleKeyDown(CHORD_DOWN), true);
  assert.equal(calls, 2);
});

test("modifier-only dictation chord ignores unrelated key events", () => {
  let calls = 0;
  const detector = createModifierChordDetector(() => calls++);

  assert.equal(detector.handleKeyDown({ ctrlKey: false, metaKey: false }), false);
  assert.equal(detector.handleKeyDown(CTRL_ONLY), false);
  assert.equal(calls, 0);
});

test("modifier-only dictation chord can be rearmed after the hook resets", () => {
  let calls = 0;
  const detector = createModifierChordDetector(() => calls++);

  detector.handleKeyDown(CHORD_DOWN);
  detector.reset();
  assert.equal(detector.handleKeyDown(CHORD_DOWN), true);
  assert.equal(calls, 2);
});

test("modifier chord reports how long it was held when either key is released", () => {
  const clock = createClock();
  const releases = [];
  const detector = createModifierChordDetector(() => undefined, {
    now: clock.now,
    onReleased: (heldMs) => releases.push(heldMs),
  });

  detector.handleKeyDown(CHORD_DOWN);
  clock.advance(250);
  detector.handleKeyDown(CHORD_DOWN); // Key auto-repeat while held.
  clock.advance(900);
  detector.handleKeyUp(CTRL_ONLY);
  detector.handleKeyUp(NO_MODIFIERS);

  assert.deepEqual(releases, [1_150]);
});

test("modifier chord does not report a release after a hook reset", () => {
  const releases = [];
  const detector = createModifierChordDetector(() => undefined, {
    onReleased: (heldMs) => releases.push(heldMs),
  });

  detector.handleKeyDown(CHORD_DOWN);
  detector.reset();
  detector.handleKeyUp(NO_MODIFIERS);

  assert.deepEqual(releases, []);
});

test("modifier chord rejects a release callback that is not a function", () => {
  assert.throws(
    () => createModifierChordDetector(() => undefined, { onReleased: "stop" }),
    TypeError
  );
});

test("holding the dictation chord records until it is released", () => {
  const clock = createClock();
  const dictation = createDictationState();
  const controller = createDictationShortcutController({ ...dictation, now: clock.now });

  controller.handleKeyDown(CHORD_DOWN);
  assert.equal(dictation.state.active, true);

  clock.advance(DICTATION_HOLD_TO_TALK_MS + 1_500);
  controller.handleKeyUp(CTRL_ONLY);

  assert.equal(dictation.state.active, false);
  assert.deepEqual(dictation.state.calls, [true, false]);
});

test("a quick tap starts hands-free dictation and the next press stops it", () => {
  const clock = createClock();
  const dictation = createDictationState();
  const controller = createDictationShortcutController({ ...dictation, now: clock.now });

  controller.handleKeyDown(CHORD_DOWN);
  clock.advance(DICTATION_HOLD_TO_TALK_MS - 250);
  controller.handleKeyUp(NO_MODIFIERS);
  assert.equal(dictation.state.active, true);

  clock.advance(4_000);
  controller.handleKeyDown(CHORD_DOWN);
  assert.equal(dictation.state.active, false);

  // Holding the stopping press must not start another recording on release.
  clock.advance(DICTATION_HOLD_TO_TALK_MS + 1_000);
  controller.handleKeyUp(NO_MODIFIERS);
  assert.equal(dictation.state.active, false);
  assert.deepEqual(dictation.state.calls, [true, false]);
});

test("the dictation chord is ignored while a recording is being processed", () => {
  const clock = createClock();
  const dictation = createDictationState();
  dictation.state.busy = true;
  const controller = createDictationShortcutController({ ...dictation, now: clock.now });

  controller.handleKeyDown(CHORD_DOWN);
  clock.advance(DICTATION_HOLD_TO_TALK_MS + 1_000);
  controller.handleKeyUp(NO_MODIFIERS);

  assert.equal(dictation.state.active, false);
  assert.deepEqual(dictation.state.calls, []);
});

test("releasing a held chord leaves dictation alone if the recording already stopped", () => {
  const clock = createClock();
  const dictation = createDictationState();
  const controller = createDictationShortcutController({ ...dictation, now: clock.now });

  controller.handleKeyDown(CHORD_DOWN);
  // The recording limit or a microphone error ends the recording early.
  dictation.state.active = false;
  clock.advance(DICTATION_HOLD_TO_TALK_MS + 9_000);
  controller.handleKeyUp(NO_MODIFIERS);

  assert.deepEqual(dictation.state.calls, [true]);
});

test("a dictation chord that could not start does not stop anything on release", () => {
  const clock = createClock();
  const calls = [];
  const controller = createDictationShortcutController({
    isActive: () => false,
    isBusy: () => false,
    setActive: (active) => {
      calls.push(active);
      return false;
    },
    now: clock.now,
  });

  controller.handleKeyDown(CHORD_DOWN);
  clock.advance(DICTATION_HOLD_TO_TALK_MS + 1_000);
  controller.handleKeyUp(NO_MODIFIERS);

  assert.deepEqual(calls, [true]);
});

test("the dictation controller forgets a held chord after a hook reset", () => {
  const clock = createClock();
  const dictation = createDictationState();
  const controller = createDictationShortcutController({ ...dictation, now: clock.now });

  controller.handleKeyDown(CHORD_DOWN);
  controller.reset();
  clock.advance(DICTATION_HOLD_TO_TALK_MS + 1_000);
  controller.handleKeyUp(NO_MODIFIERS);

  assert.equal(dictation.state.active, true);
  assert.deepEqual(dictation.state.calls, [true]);
});

function createManualTimers() {
  const timers = new Map();
  let nextId = 1;
  return {
    setTimer: (callback) => {
      const id = nextId++;
      timers.set(id, callback);
      return id;
    },
    clearTimer: (id) => {
      timers.delete(id);
    },
    fireAll: () => {
      for (const [id, callback] of [...timers]) {
        timers.delete(id);
        callback();
      }
    },
    get size() {
      return timers.size;
    },
  };
}

test("paste proceeds immediately when no modifier key is held", async () => {
  const timers = createManualTimers();
  const tracker = createModifierReleaseTracker(timers);

  tracker.update({ ctrlKey: false, metaKey: false });
  assert.equal(tracker.isHeld(), false);
  assert.equal(await tracker.waitForRelease(5_000), true);
  assert.equal(timers.size, 0);
});

test("paste waits until the user releases every modifier key", async () => {
  const timers = createManualTimers();
  const tracker = createModifierReleaseTracker(timers);
  let settled = null;

  tracker.update(CHORD_DOWN);
  const released = tracker.waitForRelease(5_000).then((value) => {
    settled = value;
    return value;
  });

  tracker.update({ ctrlKey: true, metaKey: false });
  await Promise.resolve();
  assert.equal(settled, null);

  tracker.update({ ctrlKey: false, metaKey: false, shiftKey: true });
  await Promise.resolve();
  assert.equal(settled, null);

  tracker.update(NO_MODIFIERS);
  assert.equal(await released, true);
  assert.equal(tracker.isHeld(), false);
  assert.equal(timers.size, 0);
});

test("paste gives up if modifier keys stay held past the timeout", async () => {
  const timers = createManualTimers();
  const tracker = createModifierReleaseTracker(timers);

  tracker.update({ altKey: true });
  const released = tracker.waitForRelease(5_000);
  timers.fireAll();

  assert.equal(await released, false);
  assert.equal(tracker.isHeld(), true);
});

test("a hook reset clears the key state without confirming a release", async () => {
  const timers = createManualTimers();
  const tracker = createModifierReleaseTracker(timers);

  tracker.update(CHORD_DOWN);
  const released = tracker.waitForRelease(5_000);
  tracker.reset();

  assert.equal(await released, false);
  assert.equal(tracker.isHeld(), false);
  assert.equal(timers.size, 0);
});
