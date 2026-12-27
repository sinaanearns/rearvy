import assert from "node:assert/strict";
import test from "node:test";
import type { Firestore } from "firebase-admin/firestore";
import {
  MAX_PENDING_REMINDERS,
  ReminderError,
  cancelReminder,
  completeReminder,
  createReminder,
  listPendingReminders,
  normalizeReminderText,
  snoozeReminder,
} from "./store";

type Row = Record<string, unknown>;

/** The few Firestore calls the store makes, over an in-memory map. */
function fakeDb() {
  const rows = new Map<string, Row>();
  let nextId = 1;
  const query = (filters: Array<[string, unknown]>, max: number) => ({
    where: (field: string, _op: string, value: unknown) => query([...filters, [field, value]], max),
    limit: (n: number) => query(filters, n),
    get: async () => {
      const docs = [...rows.entries()]
        .filter(([, data]) => filters.every(([field, value]) => data[field] === value))
        .slice(0, max)
        .map(([id, data]) => ({ id, exists: true, data: () => ({ ...data }) }));
      return { size: docs.length, docs };
    },
  });
  const collection = () => ({
    ...query([], Infinity),
    add: async (data: Row) => {
      const id = `r${nextId++}`;
      rows.set(id, { ...data });
      return { id };
    },
    doc: (id: string) => ({
      get: async () => {
        const data = rows.get(id);
        return { exists: Boolean(data), data: () => (data ? { ...data } : undefined) };
      },
      update: async (patch: Row) => {
        const data = rows.get(id);
        if (!data) throw new Error("missing");
        rows.set(id, { ...data, ...patch });
      },
    }),
  });
  return { db: { collection } as unknown as Firestore, rows };
}

const NOW = new Date("2026-10-03T10:00:00Z");
const IN_AN_HOUR = new Date("2026-10-03T11:00:00Z");

test("a reminder is stored for its owner with a UTC time", async () => {
  const { db, rows } = fakeDb();
  const reminder = await createReminder(db, "u1", { text: "  Send Maya   the deck ", remindAt: IN_AN_HOUR }, NOW);
  assert.equal(reminder.text, "Send Maya the deck");
  assert.equal(reminder.remindAt, "2026-10-03T11:00:00.000Z");
  assert.equal(reminder.status, "pending");
  assert.equal(rows.get(reminder.id)?.user_id, "u1");
});

test("empty text, past times and far-future times are refused", async () => {
  const { db } = fakeDb();
  await assert.rejects(createReminder(db, "u1", { text: "   ", remindAt: IN_AN_HOUR }, NOW), ReminderError);
  await assert.rejects(
    createReminder(db, "u1", { text: "x", remindAt: new Date("2026-10-03T09:00:00Z") }, NOW),
    /already passed/
  );
  await assert.rejects(
    createReminder(db, "u1", { text: "x", remindAt: new Date("2028-01-01T00:00:00Z") }, NOW),
    /up to a year/
  );
  await assert.rejects(createReminder(db, "u1", { text: "x", remindAt: new Date("nope") }, NOW), /not a time/);
});

test("a time a few seconds in the past is allowed to absorb clock drift", async () => {
  const { db } = fakeDb();
  const reminder = await createReminder(db, "u1", { text: "now", remindAt: new Date(NOW.getTime() - 20_000) }, NOW);
  assert.equal(reminder.status, "pending");
});

test("a user cannot hold more open reminders than the limit", async () => {
  const { db, rows } = fakeDb();
  for (let i = 0; i < MAX_PENDING_REMINDERS; i += 1) {
    rows.set(`seed${i}`, { user_id: "u1", status: "pending", text: "x", remind_at: IN_AN_HOUR.toISOString() });
  }
  await assert.rejects(createReminder(db, "u1", { text: "one more", remindAt: IN_AN_HOUR }, NOW), /too many/);
  // Another user is unaffected.
  await createReminder(db, "u2", { text: "fine", remindAt: IN_AN_HOUR }, NOW);
});

test("listing returns only the owner's open reminders, soonest first", async () => {
  const { db } = fakeDb();
  await createReminder(db, "u1", { text: "later", remindAt: new Date("2026-10-05T10:00:00Z") }, NOW);
  await createReminder(db, "u1", { text: "sooner", remindAt: IN_AN_HOUR }, NOW);
  await createReminder(db, "u2", { text: "not mine", remindAt: IN_AN_HOUR }, NOW);
  const done = await createReminder(db, "u1", { text: "finished", remindAt: IN_AN_HOUR }, NOW);
  await completeReminder(db, "u1", done.id, NOW);

  const list = await listPendingReminders(db, "u1");
  assert.deepEqual(list.map((reminder) => reminder.text), ["sooner", "later"]);
});

test("snoozing moves the time from now and counts the snooze", async () => {
  const { db } = fakeDb();
  const reminder = await createReminder(db, "u1", { text: "deck", remindAt: IN_AN_HOUR }, NOW);
  const later = new Date("2026-10-03T11:05:00Z");
  const snoozed = await snoozeReminder(db, "u1", reminder.id, 10, later);
  assert.equal(snoozed.remindAt, "2026-10-03T11:15:00.000Z");
  assert.equal(snoozed.snoozeCount, 1);
  const again = await snoozeReminder(db, "u1", reminder.id, 10, later);
  assert.equal(again.snoozeCount, 2);
});

test("snooze length is bounded and a finished reminder cannot be snoozed", async () => {
  const { db } = fakeDb();
  const reminder = await createReminder(db, "u1", { text: "deck", remindAt: IN_AN_HOUR }, NOW);
  await assert.rejects(snoozeReminder(db, "u1", reminder.id, 0, NOW), ReminderError);
  await assert.rejects(snoozeReminder(db, "u1", reminder.id, 1.5, NOW), ReminderError);
  await assert.rejects(snoozeReminder(db, "u1", reminder.id, 24 * 60 + 1, NOW), ReminderError);
  await completeReminder(db, "u1", reminder.id, NOW);
  await assert.rejects(snoozeReminder(db, "u1", reminder.id, 10, NOW), /already finished/);
});

test("completing or cancelling twice is harmless", async () => {
  const { db } = fakeDb();
  const reminder = await createReminder(db, "u1", { text: "deck", remindAt: IN_AN_HOUR }, NOW);
  const first = await completeReminder(db, "u1", reminder.id, NOW);
  assert.equal(first.status, "done");
  const second = await cancelReminder(db, "u1", reminder.id, new Date("2026-10-03T12:00:00Z"));
  assert.equal(second.status, "done", "the first outcome stands");
  assert.equal(second.completedAt, NOW.toISOString());
});

test("another user's reminder looks exactly like a missing one", async () => {
  const { db } = fakeDb();
  const reminder = await createReminder(db, "u1", { text: "private", remindAt: IN_AN_HOUR }, NOW);
  for (const action of [
    () => snoozeReminder(db, "u2", reminder.id, 10, NOW),
    () => completeReminder(db, "u2", reminder.id, NOW),
    () => cancelReminder(db, "u2", reminder.id, NOW),
    () => completeReminder(db, "u1", "does-not-exist", NOW),
    () => completeReminder(db, "u1", "a/b", NOW),
  ]) {
    await assert.rejects(action(), (error: unknown) => error instanceof ReminderError && error.code === "not_found");
  }
});

test("normalizeReminderText strips control characters and caps length", () => {
  assert.equal(normalizeReminderText("a\u0000b\nc"), "a b c");
  assert.equal(normalizeReminderText("x".repeat(1000)).length, 300);
  assert.equal(normalizeReminderText(42), "");
});
