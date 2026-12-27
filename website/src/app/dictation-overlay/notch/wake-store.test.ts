import assert from "node:assert/strict";
import test from "node:test";
import { WAKE_VISIBLE_MS, currentWake, resetWake, triggerWake } from "./wake-store";

test("a wake is shared by every orb, restarts on each click, and ends by itself", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  resetWake();
  assert.equal(currentWake(), 0);
  triggerWake();
  const first = currentWake();
  assert.ok(first > 0);
  t.mock.timers.tick(WAKE_VISIBLE_MS - 100);
  assert.equal(currentWake(), first, "still playing");
  triggerWake();
  assert.notEqual(currentWake(), first, "a new click is a new wake, so the animation restarts");
  t.mock.timers.tick(WAKE_VISIBLE_MS);
  assert.equal(currentWake(), 0, "over");
  resetWake();
});
