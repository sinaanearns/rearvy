import assert from "node:assert/strict";
import test from "node:test";
import { formatReminderWhen, isValidTimeZone, resolveWallTime } from "./time";

test("a wall time resolves to the right instant in zones with and without daylight saving", () => {
  assert.equal(resolveWallTime("2026-10-04T09:00", "UTC")?.toISOString(), "2026-10-04T09:00:00.000Z");
  // India has no daylight saving: UTC+5:30.
  assert.equal(resolveWallTime("2026-10-04T09:00", "Asia/Kolkata")?.toISOString(), "2026-10-04T03:30:00.000Z");
  // New York is on daylight time (UTC-4) in October and standard time (UTC-5) in December.
  assert.equal(resolveWallTime("2026-10-04T09:00", "America/New_York")?.toISOString(), "2026-10-04T13:00:00.000Z");
  assert.equal(resolveWallTime("2026-12-04T09:00", "America/New_York")?.toISOString(), "2026-12-04T14:00:00.000Z");
});

test("a wall time on the day clocks change still lands on the right side of the change", () => {
  // US clocks go back on 2026-11-01. 08:00 that morning is already standard time (UTC-5).
  assert.equal(resolveWallTime("2026-11-01T08:00", "America/New_York")?.toISOString(), "2026-11-01T13:00:00.000Z");
  // 08:00 the day before is still daylight time (UTC-4).
  assert.equal(resolveWallTime("2026-10-31T08:00", "America/New_York")?.toISOString(), "2026-10-31T12:00:00.000Z");
  // Europe/London returns to GMT on 2026-10-25.
  assert.equal(resolveWallTime("2026-10-25T09:00", "Europe/London")?.toISOString(), "2026-10-25T09:00:00.000Z");
});

test("bad wall times and zones resolve to null", () => {
  assert.equal(resolveWallTime("tomorrow 9am", "UTC"), null);
  assert.equal(resolveWallTime("2026-02-30T09:00", "UTC"), null);
  assert.equal(resolveWallTime("2026-10-04T25:00", "UTC"), null);
  assert.equal(resolveWallTime("2026-13-04T09:00", "UTC"), null);
  assert.equal(resolveWallTime("2026-10-04T09:00", "Mars/Olympus"), null);
  assert.equal(resolveWallTime("2026-10-04T09:00", ""), null);
});

test("seconds are accepted and a space may replace the T", () => {
  assert.equal(resolveWallTime("2026-10-04 09:00:30", "UTC")?.toISOString(), "2026-10-04T09:00:30.000Z");
});

test("isValidTimeZone", () => {
  assert.equal(isValidTimeZone("Asia/Kolkata"), true);
  assert.equal(isValidTimeZone("UTC"), true);
  assert.equal(isValidTimeZone("nowhere"), false);
});

test("formatReminderWhen names today and tomorrow in the user's zone", () => {
  const now = new Date("2026-10-04T10:00:00Z"); // 15:30 in Kolkata
  assert.equal(formatReminderWhen("2026-10-04T12:00:00Z", "Asia/Kolkata", now), "Today 5:30 PM");
  assert.equal(formatReminderWhen("2026-10-05T03:30:00Z", "Asia/Kolkata", now), "Tomorrow 9:00 AM");
  assert.match(formatReminderWhen("2026-10-09T03:30:00Z", "Asia/Kolkata", now), /^Fri, Oct 9 9:00 AM$/);
});

test("the same instant can be a different day in another zone", () => {
  const now = new Date("2026-10-04T23:00:00Z");
  // 23:00 UTC is already the 5th in Kolkata (04:30), so the 5th at 05:00 is "Today" there.
  assert.equal(formatReminderWhen("2026-10-05T05:00:00Z", "UTC", now), "Tomorrow 5:00 AM");
  assert.equal(formatReminderWhen("2026-10-05T05:00:00Z", "Asia/Kolkata", now), "Today 10:30 AM");
});
