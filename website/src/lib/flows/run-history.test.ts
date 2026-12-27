import assert from "node:assert/strict";
import test from "node:test";

import { buildRunHistory } from "./run-history";

test("buildRunHistory returns one UTC day per bucket ending today", () => {
  const now = new Date("2026-10-10T22:38:00Z");
  const history = buildRunHistory([], now);
  assert.equal(history.length, 30);
  assert.equal(history[0].date, "2026-09-11");
  assert.equal(history[29].date, "2026-10-10");
  assert.ok(history.every((day) => day.total === 0 && day.failed === 0));
});

test("buildRunHistory counts runs and failures and ignores runs outside the window", () => {
  const now = new Date("2026-10-10T12:00:00Z");
  const history = buildRunHistory(
    [
      { at: "2026-10-10T01:00:00Z", failed: false },
      { at: "2026-10-10T02:00:00Z", failed: true },
      { at: "2026-10-09T23:59:59Z", failed: false },
      { at: "2026-08-01T00:00:00Z", failed: false },
      { at: "not a date", failed: false },
    ],
    now
  );
  assert.deepEqual(history[29], { date: "2026-10-10", total: 2, failed: 1 });
  assert.deepEqual(history[28], { date: "2026-10-09", total: 1, failed: 0 });
  assert.equal(history.reduce((sum, day) => sum + day.total, 0), 3);
});

test("local bucketing uses the runtime's calendar day", () => {
  const now = new Date(2026, 9, 10, 23, 0);
  const lateTonight = new Date(2026, 9, 10, 23, 30).toISOString();
  const history = buildRunHistory([{ at: lateTonight, failed: false }], now, { local: true });
  assert.equal(history[29].date, "2026-10-10");
  assert.equal(history[29].total, 1);
});
