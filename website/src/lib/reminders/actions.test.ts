import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SNOOZE_MINUTES, parseReminderAction, reminderErrorStatus } from "./actions";
import { ReminderError } from "./store";

test("snooze defaults to ten minutes and accepts a whole number of minutes", () => {
  assert.deepEqual(parseReminderAction({ action: "snooze" }), { action: "snooze", minutes: DEFAULT_SNOOZE_MINUTES });
  assert.deepEqual(parseReminderAction({ action: "snooze", minutes: 30 }), { action: "snooze", minutes: 30 });
});

test("bad snooze lengths are rejected", () => {
  for (const minutes of [0, -5, 1.5, 1441, "10", null, NaN]) {
    assert.throws(() => parseReminderAction({ action: "snooze", minutes }), ReminderError, String(minutes));
  }
});

test("complete and dismiss need no other field", () => {
  assert.deepEqual(parseReminderAction({ action: "complete" }), { action: "complete" });
  assert.deepEqual(parseReminderAction({ action: "dismiss", minutes: 5 }), { action: "dismiss" });
});

test("unknown actions and non-objects are rejected", () => {
  for (const body of [{ action: "delete" }, { action: 7 }, {}, null, "snooze", ["snooze"]]) {
    assert.throws(() => parseReminderAction(body), ReminderError);
  }
});

test("store errors map to HTTP statuses", () => {
  assert.equal(reminderErrorStatus(new ReminderError("x", "not_found")), 404);
  assert.equal(reminderErrorStatus(new ReminderError("x", "not_pending")), 409);
  assert.equal(reminderErrorStatus(new ReminderError("x", "limit")), 429);
  assert.equal(reminderErrorStatus(new ReminderError("x", "invalid")), 400);
});
