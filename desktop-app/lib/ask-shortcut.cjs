"use strict";

// Hold Ctrl + Alt and circle something on screen, like holding Ctrl + Win
// dictates: nothing is recorded; letting go asks Maria what you circled. Two safeguards keep ordinary typing from triggering it. The keys must
// be held a moment before anything starts, and any other key pressed during the
// hold cancels it, because Ctrl + Alt is also how many keyboards type
// characters (AltGr) and how other shortcuts begin.

const ASK_HOLD_START_MS = 300;

/** uiohook key codes of modifiers; pressing one of these never cancels a hold. */
const MODIFIER_KEYCODES = new Set([29, 3613, 56, 3640, 42, 54, 3675, 3676]);

const isChord = (event) => Boolean(event?.ctrlKey && event?.altKey && !event?.metaKey);

function createAskShortcutController({
  isBlocked = () => false,
  onStart,
  onStop,
  onAbort = () => {},
  holdMs = ASK_HOLD_START_MS,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
}) {
  if (typeof onStart !== "function" || typeof onStop !== "function") {
    throw new TypeError("Ask shortcut callbacks are required.");
  }
  let down = false;
  let started = false;
  let poisoned = false;
  let timer = null;

  function clearTimer() {
    if (timer !== null) clearTimeoutFn(timer);
    timer = null;
  }

  /** The chord ended. A hold that started is stopped; a tap that never started is simply dropped. */
  function finish() {
    clearTimer();
    const wasStarted = started;
    down = false;
    started = false;
    poisoned = false;
    if (wasStarted) onStop({ cancelled: false });
    else onAbort();
  }

  return {
    handleKeyDown(event) {
      if (!isChord(event)) {
        // Another modifier joined (for example Win, which is dictation) or one was released.
        if (down) finish();
        return;
      }
      if (!down) {
        down = true;
        started = false;
        poisoned = false;
        timer = setTimeoutFn(() => {
          timer = null;
          if (down && !poisoned && !isBlocked()) {
            started = true;
            onStart();
          }
        }, holdMs);
        return;
      }
      if (MODIFIER_KEYCODES.has(event?.keycode)) return;
      // A letter, arrow or function key during the hold: this is a different shortcut.
      poisoned = true;
      if (started) {
        clearTimer();
        started = false;
        onStop({ cancelled: true });
      } else {
        clearTimer();
      }
    },
    handleKeyUp(event) {
      if (down && !isChord(event)) finish();
    },
    isHolding: () => started,
    reset() {
      clearTimer();
      down = false;
      started = false;
      poisoned = false;
    },
  };
}

module.exports = { ASK_HOLD_START_MS, MODIFIER_KEYCODES, createAskShortcutController };
