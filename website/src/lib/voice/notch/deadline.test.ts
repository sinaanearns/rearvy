import assert from "node:assert/strict";
import test from "node:test";
import { DeadlineError, withDeadline } from "./deadline";

test("work that finishes in time returns its result and leaves nothing running", async () => {
  let stopped = false;
  assert.equal(await withDeadline(Promise.resolve("done"), 1_000, () => { stopped = true; }), "done");
  assert.equal(stopped, false);
});

test("work that never finishes is stopped and reported", async () => {
  let stopped = false;
  await assert.rejects(
    withDeadline(new Promise(() => undefined), 20, () => { stopped = true; }),
    (error: unknown) => error instanceof DeadlineError && /taking too long/.test(error.message),
  );
  assert.equal(stopped, true, "the underlying request is told to stop");
});

test("an error from the work itself is passed through unchanged", async () => {
  await assert.rejects(withDeadline(Promise.reject(new Error("boom")), 1_000), /boom/);
});
