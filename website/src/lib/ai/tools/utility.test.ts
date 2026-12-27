import assert from "node:assert/strict";
import test from "node:test";
import { getCurrentDate } from "./utility.ts";

test("the date tool keeps the calendar date and weekday in UTC across local midnight", async context => {
  const previousTimezone = process.env.TZ;
  process.env.TZ = "Asia/Kolkata";
  context.after(() => {
    if (previousTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = previousTimezone;
  });
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 9, 1, 21, 30) });
  const result = await getCurrentDate().execute!({}, { toolCallId: "date-test", messages: [] });
  assert.ok("date" in result);
  assert.equal(result.date, "2026-10-01");
  assert.equal(result.dayOfWeek, "Thursday");
});
