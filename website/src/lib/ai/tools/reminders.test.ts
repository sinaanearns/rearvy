import assert from "node:assert/strict";
import test from "node:test";
import type { Firestore } from "firebase-admin/firestore";
import type { ToolContext } from "../types";
import { cancelReminder, getReminderTools, listReminders, setReminder } from "./reminders";

type Row = Record<string, unknown>;

function context(timezone: string | null = "Asia/Kolkata") {
  const reminders = new Map<string, Row>();
  let nextId = 1;
  const query = (filters: Array<[string, unknown]>) => ({
    where: (field: string, _op: string, value: unknown) => query([...filters, [field, value]]),
    limit: () => query(filters),
    get: async () => {
      const docs = [...reminders.entries()]
        .filter(([, data]) => filters.every(([field, value]) => data[field] === value))
        .map(([id, data]) => ({ id, exists: true, data: () => ({ ...data }) }));
      return { size: docs.length, docs };
    },
  });
  const db = {
    collection: (name: string) => {
      if (name === "profiles") {
        return {
          doc: () => ({
            get: async () => ({ exists: timezone !== null, data: () => ({ timezone }) }),
          }),
        };
      }
      return {
        ...query([]),
        add: async (data: Row) => {
          const id = `r${nextId++}`;
          reminders.set(id, { ...data });
          return { id };
        },
        doc: (id: string) => ({
          get: async () => ({ exists: reminders.has(id), data: () => reminders.get(id) }),
          update: async (patch: Row) => reminders.set(id, { ...reminders.get(id), ...patch }),
        }),
      };
    },
  } as unknown as Firestore;
  return { ctx: { userId: "u1", adminDb: db } satisfies ToolContext, reminders };
}

type Executable = {
  execute: (input: unknown, options: unknown) => Promise<Record<string, unknown>>;
  inputSchema: { safeParse: (input: unknown) => { success: boolean } };
  needsApproval?: unknown;
};
const run = (tool: unknown, input: unknown) =>
  (tool as Executable).execute(input, { toolCallId: "t", messages: [] });

test("the tool set exposes the three reminder tools and none needs approval", () => {
  const { ctx } = context();
  const tools = getReminderTools(ctx);
  assert.deepEqual(Object.keys(tools).sort(), ["cancelReminder", "listReminders", "setReminder"]);
  for (const tool of Object.values(tools)) assert.equal((tool as unknown as Executable).needsApproval, undefined);
});

test("exactly one way of giving the time is accepted", () => {
  const { ctx } = context();
  const schema = (setReminder(ctx) as unknown as Executable).inputSchema;
  assert.equal(schema.safeParse({ text: "x", inMinutes: 10 }).success, true);
  assert.equal(schema.safeParse({ text: "x", localTime: "2026-10-05T09:00" }).success, true);
  assert.equal(schema.safeParse({ text: "x" }).success, false);
  assert.equal(schema.safeParse({ text: "x", inMinutes: 10, localTime: "2026-10-05T09:00" }).success, false);
  assert.equal(schema.safeParse({ text: "", inMinutes: 10 }).success, false);
});

test("a relative reminder is stored and described in the user's own timezone", async () => {
  const { ctx, reminders } = context();
  const result = await run(setReminder(ctx), { text: "Send Maya the deck", inMinutes: 30 });
  assert.equal(result.ok, true);
  assert.equal(result.timeZone, "Asia/Kolkata");
  assert.match(String(result.message), /Send Maya the deck/);
  assert.equal(reminders.size, 1);
  const stored = [...reminders.values()][0];
  const delta = Date.parse(String(stored.remind_at)) - Date.now();
  assert.ok(delta > 29 * 60_000 && delta < 31 * 60_000);
});

test("a local wall time is resolved with the profile timezone", async () => {
  const { ctx, reminders } = context("Asia/Kolkata");
  const target = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
  const day = target.toISOString().slice(0, 10);
  const result = await run(setReminder(ctx), { text: "Call the bank", localTime: `${day}T09:00` });
  assert.equal(result.ok, true);
  const stored = [...reminders.values()][0];
  // 09:00 in India (UTC+5:30) is 03:30 UTC.
  assert.equal(String(stored.remind_at).slice(11, 16), "03:30");
});

test("a missing profile timezone falls back to UTC", async () => {
  const { ctx, reminders } = context(null);
  const day = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const result = await run(setReminder(ctx), { text: "x", localTime: `${day}T09:00` });
  assert.equal(result.ok, true);
  assert.equal(result.timeZone, "UTC");
  assert.equal(String([...reminders.values()][0].remind_at).slice(11, 16), "09:00");
});

test("a time in the past or an unusable time is reported, not stored", async () => {
  const { ctx, reminders } = context();
  const past = await run(setReminder(ctx), { text: "x", localTime: "2020-01-01T09:00" });
  assert.equal(past.ok, false);
  assert.match(String(past.error), /already passed/);
  const garbled = await run(setReminder(ctx), { text: "x", localTime: "tomorrow 9am" });
  assert.equal(garbled.ok, false);
  assert.equal(reminders.size, 0);
});

test("remindAt without an offset is refused so a wrong timezone is never assumed", async () => {
  const { ctx, reminders } = context();
  const naive = await run(setReminder(ctx), { text: "x", remindAt: "2099-01-01T09:00:00" });
  assert.equal(naive.ok, false);
  const explicit = await run(setReminder(ctx), { text: "x", remindAt: new Date(Date.now() + 3_600_000).toISOString() });
  assert.equal(explicit.ok, true);
  assert.equal(reminders.size, 1);
});

test("listing and cancelling go through the same store", async () => {
  const { ctx } = context();
  const created = await run(setReminder(ctx), { text: "Stretch", inMinutes: 5 });
  const id = (created.reminder as { id: string }).id;

  const listed = await run(listReminders(ctx), { limit: 20 });
  assert.equal((listed.reminders as unknown[]).length, 1);

  const cancelled = await run(cancelReminder(ctx), { id });
  assert.equal(cancelled.ok, true);
  assert.equal(((await run(listReminders(ctx), { limit: 20 })).reminders as unknown[]).length, 0);

  const missing = await run(cancelReminder(ctx), { id: "nope" });
  assert.equal(missing.ok, false);
});
