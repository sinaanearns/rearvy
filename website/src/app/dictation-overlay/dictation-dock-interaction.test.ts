import assert from "node:assert/strict";
import test from "node:test";

import { getDictationDockInteractionPolicy } from "./dictation-dock-interaction";

test("keeps mouse events and the expanded dock active during a pointer interaction", () => {
  assert.deepEqual(
    getDictationDockInteractionPolicy({
      pointerInside: false,
      pointerActive: true,
      phase: "idle",
      voiceAgentActive: false,
    }),
    { ignoreMouseEvents: false, scheduleAutoCollapse: false },
  );
});

test("restores passthrough and allows collapse after an idle drag ends outside", () => {
  assert.deepEqual(
    getDictationDockInteractionPolicy({
      pointerInside: false,
      pointerActive: false,
      phase: "idle",
      voiceAgentActive: false,
    }),
    { ignoreMouseEvents: true, scheduleAutoCollapse: true },
  );
});

test("keeps the dock expanded while the pointer, dictation, or Maria voice session is active", () => {
  assert.deepEqual(
    getDictationDockInteractionPolicy({
      pointerInside: true,
      pointerActive: false,
      phase: "idle",
      voiceAgentActive: false,
    }),
    { ignoreMouseEvents: false, scheduleAutoCollapse: false },
  );
  assert.equal(
    getDictationDockInteractionPolicy({
      pointerInside: false,
      pointerActive: false,
      phase: "recording",
      voiceAgentActive: false,
    }).scheduleAutoCollapse,
    false,
  );
  assert.equal(
    getDictationDockInteractionPolicy({
      pointerInside: false,
      pointerActive: false,
      phase: "idle",
      voiceAgentActive: true,
    }).scheduleAutoCollapse,
    false,
  );
});
