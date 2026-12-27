"use strict";

// A chord held at least this long is push-to-talk: releasing it stops the
// recording. A shorter tap toggles hands-free recording instead.
const DICTATION_HOLD_TO_TALK_MS = 400;

/**
 * Detect a modifier-only chord without retaining or forwarding other keys.
 * The hook API reports modifier state on each global keyboard event, so the
 * chord fires once when both keys first become pressed and rearms on release.
 * `onReleased` receives how long the chord was held.
 */
function createModifierChordDetector(onPressed, { onReleased, now = Date.now } = {}) {
  if (typeof onPressed !== "function") {
    throw new TypeError("A modifier chord callback is required.");
  }
  if (onReleased !== undefined && typeof onReleased !== "function") {
    throw new TypeError("The modifier chord release callback must be a function.");
  }

  let chordPressed = false;
  let pressedAt = 0;

  function reset() {
    chordPressed = false;
  }

  function release() {
    if (!chordPressed) return;
    chordPressed = false;
    onReleased?.(Math.max(0, now() - pressedAt));
  }

  function handleKeyDown(event) {
    const chordIsDown = Boolean(event?.ctrlKey && event?.metaKey);
    if (!chordIsDown) {
      release();
      return false;
    }
    if (chordPressed) return false;

    chordPressed = true;
    pressedAt = now();
    onPressed();
    return true;
  }

  function handleKeyUp(event) {
    if (!event?.ctrlKey || !event?.metaKey) {
      release();
    }
  }

  return { handleKeyDown, handleKeyUp, reset };
}

/**
 * Map the modifier chord to dictation. A quick tap toggles hands-free
 * recording; holding the chord records until either modifier is released.
 * `setActive` returns false when dictation cannot change state.
 */
function createDictationShortcutController({
  isActive,
  isBusy,
  setActive,
  holdToTalkMs = DICTATION_HOLD_TO_TALK_MS,
  now = Date.now,
}) {
  let startedByCurrentPress = false;

  const detector = createModifierChordDetector(
    () => {
      startedByCurrentPress = false;
      if (isBusy()) return;
      if (isActive()) {
        setActive(false);
        return;
      }
      startedByCurrentPress = setActive(true) !== false;
    },
    {
      now,
      onReleased: (heldMs) => {
        const stopRecording = startedByCurrentPress && heldMs >= holdToTalkMs && isActive();
        startedByCurrentPress = false;
        if (stopRecording) setActive(false);
      },
    }
  );

  return {
    handleKeyDown: detector.handleKeyDown,
    handleKeyUp: detector.handleKeyUp,
    reset() {
      startedByCurrentPress = false;
      detector.reset();
    },
  };
}

function hasModifierDown(event) {
  return Boolean(event?.ctrlKey || event?.metaKey || event?.altKey || event?.shiftKey);
}

/**
 * Track whether the user still holds a modifier key, so a synthetic paste is
 * not combined with it. Pasting while Win is down sends Win+Ctrl+V, which
 * opens the Windows sound output panel instead of pasting the text.
 */
function createModifierReleaseTracker({ setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let held = false;
  const waiters = new Set();

  function settle(released) {
    for (const finish of [...waiters]) finish(released);
  }

  function update(event) {
    held = hasModifierDown(event);
    if (!held) settle(true);
  }

  /** Resolves true once no modifier is held, or false after `timeoutMs`. */
  function waitForRelease(timeoutMs) {
    if (!held) return Promise.resolve(true);

    return new Promise((resolve) => {
      let timer = null;
      const finish = (released) => {
        waiters.delete(finish);
        clearTimer(timer);
        resolve(released);
      };
      timer = setTimer(() => finish(false), timeoutMs);
      waiters.add(finish);
    });
  }

  /** Forget the key state when the hook stops; pending waits do not paste. */
  function reset() {
    held = false;
    settle(false);
  }

  return { update, isHeld: () => held, waitForRelease, reset };
}

module.exports = {
  DICTATION_HOLD_TO_TALK_MS,
  createDictationShortcutController,
  createModifierChordDetector,
  createModifierReleaseTracker,
};
