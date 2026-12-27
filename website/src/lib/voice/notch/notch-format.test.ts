import assert from "node:assert/strict";
import test from "node:test";
import { formatEventWhen, formatModified, formatReminderTime, summarizeRecipients, formatElapsed, formatMeetingHeadline } from "./notch-format";

const TZ = "Asia/Kolkata";
// Saturday 3 Oct 2026, 15:30 in Kolkata.
const NOW = new Date("2026-10-03T10:00:00Z");

test("an event on a weekday this week reads like the reference card", () => {
  // Thursday 8 Oct, 14:00-14:30 in Kolkata.
  assert.equal(formatEventWhen("2026-10-08T08:30:00Z", "2026-10-08T09:00:00Z", NOW, TZ), "Thursday · 2:00 – 2:30 PM");
});

test("the meridiem is repeated when the range crosses noon", () => {
  assert.equal(formatEventWhen("2026-10-08T06:00:00Z", "2026-10-08T07:30:00Z", NOW, TZ), "Thursday · 11:30 AM – 1:00 PM");
});

test("today, tomorrow and distant dates are named plainly", () => {
  assert.equal(formatEventWhen("2026-10-03T12:00:00Z", "2026-10-03T13:00:00Z", NOW, TZ), "Today · 5:30 – 6:30 PM");
  assert.equal(formatEventWhen("2026-10-04T03:30:00Z", null, NOW, TZ), "Tomorrow · 9:00 AM");
  assert.equal(formatEventWhen("2026-10-20T08:30:00Z", "2026-10-20T09:00:00Z", NOW, TZ), "Tue, Oct 20 · 2:00 – 2:30 PM");
});

test("a missing or invalid start is not guessed", () => {
  assert.equal(formatEventWhen(null, null, NOW, TZ), "Time to be confirmed");
  assert.equal(formatEventWhen("garbage", null, NOW, TZ), "Time to be confirmed");
});

test("an end before the start is ignored", () => {
  assert.equal(formatEventWhen("2026-10-08T08:30:00Z", "2026-10-08T08:00:00Z", NOW, TZ), "Thursday · 2:00 PM");
});

test("modified time is the clock today and the date otherwise", () => {
  assert.equal(formatModified("2026-10-03T08:32:00Z", NOW, TZ), "2:02 PM");
  assert.equal(formatModified("2026-09-30T08:32:00Z", NOW, TZ), "Sep 30");
  assert.equal(formatModified("2025-09-30T08:32:00Z", NOW, TZ), "Sep 30, 2025");
  assert.equal(formatModified(null, NOW, TZ), "");
  assert.equal(formatModified("nope", NOW, TZ), "");
});

test("a reminder time names today and tomorrow", () => {
  assert.equal(formatReminderTime("2026-10-03T12:00:00Z", NOW, TZ), "Today 5:30 PM");
  assert.equal(formatReminderTime("2026-10-04T03:30:00Z", NOW, TZ), "Tomorrow 9:00 AM");
  assert.equal(formatReminderTime("bad", NOW, TZ), "");
});

test("recipients collapse after the first", () => {
  assert.equal(summarizeRecipients([]), "");
  assert.equal(summarizeRecipients(["a@x.com"]), "a@x.com");
  assert.equal(summarizeRecipients(["a@x.com", "b@x.com", "c@x.com"]), "a@x.com +2");
});

test("names a detected meeting without repeating the word meeting", () => {
  assert.equal(formatMeetingHeadline("Zoom"), "Zoom meeting detected");
  assert.equal(formatMeetingHeadline("Google Meet"), "Google Meet meeting detected");
  assert.equal(formatMeetingHeadline("Slack huddle"), "Slack huddle detected");
  assert.equal(formatMeetingHeadline("Discord call"), "Discord call detected");
  assert.equal(formatMeetingHeadline("  "), "Meeting detected");
});

test("formats a recording's elapsed time", () => {
  assert.equal(formatElapsed(0), "0:00");
  assert.equal(formatElapsed(83_000), "1:23");
  assert.equal(formatElapsed(3_723_000), "1:02:03");
  assert.equal(formatElapsed(Number.NaN), "0:00");
});
