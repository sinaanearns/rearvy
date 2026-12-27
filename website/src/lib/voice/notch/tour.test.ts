import assert from "node:assert/strict";
import test from "node:test";
import { buildTour, isTourRequest } from "./tour";

test("tour requests are recognised in natural wording", () => {
  for (const spoken of [
    "Give me a tour",
    "can you show me around",
    "take me on a quick tour",
    "How do I use you?",
    "what can you do",
    "start the walkthrough",
  ]) {
    assert.equal(isTourRequest(spoken), true, spoken);
  }
});

test("ordinary requests are not tours", () => {
  for (const spoken of ["what can you do about this error", "email David", "how do I use this button", "what's on my screen", ""]) {
    assert.equal(isTourRequest(spoken), false, spoken);
  }
});

test("the tour points only at controls that are on screen, in order", () => {
  const all = buildTour("Ctrl + Win", {
    dictate: { x: 300, y: 28 },
    memory: { x: 340, y: 28 },
    openRearvy: { x: 380, y: 28 },
  });
  assert.deepEqual(all.targets.map((target) => target.label), [
    "Dictate: hold Ctrl + Win",
    "What I remember about you",
    "Open the full Rearvy app",
  ]);
  const some = buildTour("Ctrl + Win", { dictate: null, memory: null, openRearvy: { x: 380, y: 28 } });
  assert.equal(some.targets.length, 1);
  const none = buildTour("Ctrl + Win", { dictate: null, memory: null, openRearvy: null });
  assert.deepEqual(none.targets, []);
  assert.ok(none.text.includes("Hold Ctrl + Win to dictate"), "the spoken tour works without any pointer");
  assert.ok(none.text.includes("Escape"));
});
