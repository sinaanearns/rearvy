import assert from "node:assert/strict";
import test from "node:test";
import { findDueMeetingReminders, readScheduledCalendarEvent } from "./calendar-events";

const now = Date.parse("2026-12-07T10:00:00Z");
const meeting = {
  id: "meeting-1", summary: "Planning", start: { dateTime: "2026-12-07T15:35:00+05:30" },
};

test("reminders only include timed, accepted events starting within five minutes", () => {
  const reminders = findDueMeetingReminders([
    meeting,
    { ...meeting, status: "cancelled" },
    { ...meeting, attendees: [{ self: true, responseStatus: "declined" }] },
    { ...meeting, start: { date: "2026-12-07" } },
    { ...meeting, eventType: "focusTime" },
    { ...meeting, start: { dateTime: "2026-12-07T10:00:00Z" } },
    { ...meeting, start: { dateTime: "2026-12-07T10:05:01Z" } },
  ], now);
  assert.deepEqual(reminders, [{
    title: "Planning", minutes: 5, startsAt: now + 300_000, key: "meeting-1:2026-12-07T10:05:00.000Z",
  }]);
  assert.equal(findDueMeetingReminders([meeting], now + 60_000)[0]?.key, reminders[0]?.key);
});

test("calendar cards preserve all-day events and reject invalid dates", () => {
  assert.equal(readScheduledCalendarEvent({ ...meeting, start: { date: "2026-12-07" } })?.start, "2026-12-07");
  assert.equal(readScheduledCalendarEvent({ ...meeting, start: { dateTime: "no date" } }), null);
});
