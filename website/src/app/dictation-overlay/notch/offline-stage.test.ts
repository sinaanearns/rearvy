import assert from "node:assert/strict";
import test from "node:test";
import { nextBubbleStage } from "./offline-stage";

test("going offline sends Maria to sleep from any stage", () => {
  assert.equal(nextBubbleStage("hidden", false), "sleeping");
  assert.equal(nextBubbleStage("waking", false), "sleeping");
  assert.equal(nextBubbleStage("sleeping", false), "sleeping");
});

test("coming back online wakes her once, and an online notch stays hidden", () => {
  assert.equal(nextBubbleStage("sleeping", true), "waking");
  assert.equal(nextBubbleStage("waking", true), "waking");
  assert.equal(nextBubbleStage("hidden", true), "hidden");
});
