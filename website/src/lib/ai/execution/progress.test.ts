import assert from "node:assert/strict";
import test from "node:test";
import { createProgressReporter } from "./progress";

test("live events arrive before the snapshot and replay only missing transitions", () => {
  const events: string[] = [];
  const report = createProgressReporter((event, data) => events.push([data.task_id, event, data.step_id].join("/")));
  const step = { id: "one", name: "Review" };
  report("a", { step: { ...step, status: "running" } });
  assert.deepEqual(events, ["a/step_started/one"]);
  for (let i = 0; i < 2; i++) report("a", { step: { ...step, status: "succeeded" } });
  report("a", { step: { ...step, id: "two", status: "blocked" } });
  report("b", { step: { ...step, status: "failed" } });
  assert.deepEqual(events, [
    "a/step_started/one", "a/step_done/one", "a/step_failed/two", "b/step_failed/one",
  ]);
});

test("client disconnects do not interrupt execution or trigger new writes", () => {
  let calls = 0;
  const report = createProgressReporter(() => { calls++; throw Error("closed"); });
  for (const status of ["running", "failed"] as const) {
    report("a", { step: { id: "one", name: "Review", status } });
  }
  assert.equal(calls, 1);
});
