import assert from "node:assert/strict";
import test from "node:test";
import type { Firestore } from "firebase-admin/firestore";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import { LATER_DELAY_MS, dismissalId } from "./dismissals";
import { runIslandAction } from "./actions";
import { buildIslandSnapshot, type CalendarEventLite } from "./snapshot";
import { parseIslandSnapshot } from "@/lib/voice/notch/island/island-wire";

const NOW = Date.parse("2026-10-03T12:00:00Z");
const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

function fresh() {
  const memory = new InMemoryFirestore();
  return { memory, db: memory as unknown as Firestore };
}

async function put(memory: InMemoryFirestore, collection: string, id: string, data: Record<string, unknown>) {
  await memory.collection(collection).doc(id).set(data);
}

const supplierSuggestion = {
  key: "supplier:acme",
  fingerprint: "fp-1",
  why: "Onboarding cannot finish without the supplier’s registration document.",
  observed: ["No registration document in the records checked"],
  hypotheses: ["It may have been shared through another channel"],
  checked: ["Gmail: 12 messages", "Drive: Suppliers folder"],
  nextStep: "Ask the supplier to send the document.",
};

async function seedAlert(memory: InMemoryFirestore, overrides: Record<string, unknown> = {}, id = "a1") {
  await put(memory, COLLECTIONS.ASSISTANT_ALERTS, id, {
    user_id: "u1",
    chat_id: "chat1",
    title: "Supplier documents need review",
    summary: "The registration document is missing from the records checked.",
    message_text: "x",
    severity: "info",
    source: "proactive-assistant",
    is_read: false,
    created_at: iso(-3_600_000),
    updated_at: iso(-3_600_000),
    suggestion: supplierSuggestion,
    evidence: [{ id: "e1", kind: "email", label: "Supplier onboarding email", href: "/chat/chat1", source: "Gmail" }],
    ...overrides,
  });
}

async function snapshot(db: Firestore, now = NOW, extra: Partial<Parameters<typeof buildIslandSnapshot>[0]> = {}, userId = "u1") {
  return buildIslandSnapshot({ db, userId, now, ...extra });
}

test("an alert with suggestion metadata becomes an evidence-backed suggestion", async () => {
  const { memory, db } = fresh();
  await seedAlert(memory);
  const { activities } = await snapshot(db);
  assert.equal(activities.length, 1);
  const [item] = activities;
  assert.equal(item.kind, "suggestion");
  assert.equal(item.id, "alert:a1");
  assert.equal(item.urgent, undefined);
  assert.deepEqual(item.actions.map((a) => a.id), ["review", "start", "later", "dismiss"]);
  assert.deepEqual(item.suggestion?.observed, ["No registration document in the records checked"]);
  assert.deepEqual(item.suggestion?.hypotheses, ["It may have been shared through another channel"]);
  assert.equal(item.suggestion?.checked.length, 2);
  assert.equal(item.evidence[0].href, "/chat/chat1");
});

test("recent warnings and critical insights reach the dock as urgent ahead of ordinary suggestions", async () => {
  const { memory, db } = fresh();
  await seedAlert(memory, { severity: "warning", created_at: iso(-2000) }, "warning");
  await seedAlert(memory, { created_at: iso(-200) }, "ordinary");
  await put(memory, COLLECTIONS.INSIGHTS, "critical", {
    user_id: "u1", severity: "critical", title: "Critical insight", summary: "Review this now", generated_at: iso(-1500),
  });
  const payload = parseIslandSnapshot(await snapshot(db), "u1", NOW);
  assert.deepEqual(payload?.activities.map(({ id, urgent }) => [id, urgent]), [
    ["insight:critical", true], ["alert:warning", true], ["alert:ordinary", undefined],
  ]);

  await runIslandAction(db, "u1", { action: "dismiss", activityId: "alert:warning" }, NOW);
  const afterDismissal = parseIslandSnapshot(await snapshot(db), "u1", NOW);
  assert.deepEqual(afterDismissal?.activities.filter((activity) => activity.urgent).map((activity) => activity.id), ["insight:critical"]);
});

test("the snapshot is built for one account and parses for that account only", async () => {
  const { memory, db } = fresh();
  await seedAlert(memory);
  await seedAlert(memory, { user_id: "u2" }, "a2");
  const mine = await snapshot(db);
  assert.deepEqual(mine.activities.map((a) => a.id), ["alert:a1"]);
  const theirs = await snapshot(db, NOW, {}, "u2");
  assert.deepEqual(theirs.activities.map((a) => a.id), ["alert:a2"]);
  assert.ok(parseIslandSnapshot(JSON.parse(JSON.stringify(mine)), "u1", NOW));
  assert.equal(parseIslandSnapshot(JSON.parse(JSON.stringify(mine)), "u2", NOW), null);
});

test("older alerts stay compatible: only a recent warning shows, and it points to the conversation", async () => {
  const { memory, db } = fresh();
  const legacy = { suggestion: undefined, evidence: undefined };
  await seedAlert(memory, { ...legacy, severity: "info" }, "info");
  await seedAlert(memory, { ...legacy, severity: "warning" }, "warn");
  await seedAlert(memory, { ...legacy, severity: "warning", created_at: iso(-3 * 24 * 3600_000) }, "old");
  await seedAlert(memory, { ...legacy, severity: "warning", is_read: true }, "read");
  const { activities } = await snapshot(db);
  assert.deepEqual(activities.map((a) => a.id), ["alert:warn"]);
  assert.equal(activities[0].evidence[0].href, "/chat/chat1");
  assert.deepEqual(activities[0].suggestion?.observed, []);
});

test("Maria's existing saved work alerts display readable validation errors while retaining raw diagnostics", async () => {
  const { memory, db } = fresh();
  const raw = 'I couldn\'t finish Get collections overview (last 30 days): Tool input validation failed: Type validation failed: Value: {}. Error message: [{"expected":"string","code":"invalid_type","path":["periodStart"]}]';
  await seedAlert(memory, {
    title: "Rearvy: Find investors for Rearvy", summary: raw,
    severity: "warning", source: "work-agent", suggestion: undefined, evidence: undefined,
  });
  const [activity] = (await snapshot(db)).activities;
  assert.match(activity.suggestion!.why, /missing or invalid details/);
  assert.equal(activity.detail, activity.suggestion!.why);
  assert.ok(!/Type validation|invalid_type|periodStart|Value:/.test(activity.suggestion!.why));
  assert.equal((await memory.collection(COLLECTIONS.ASSISTANT_ALERTS).doc("a1").get()).data()?.summary, raw);
});

test("dismissal persists, and the suggestion returns only when its evidence changes materially", async () => {
  const { memory, db } = fresh();
  await seedAlert(memory);
  assert.deepEqual(await runIslandAction(db, "u1", { action: "dismiss", activityId: "alert:a1" }, NOW), { ok: true });
  assert.equal((await snapshot(db)).activities.length, 0);
  assert.equal((await snapshot(db, NOW + 5 * 24 * 3600_000)).activities.length, 0, "stays dismissed over time");

  // The checked records changed: a different fingerprint resurfaces it.
  await seedAlert(memory, { suggestion: { ...supplierSuggestion, fingerprint: "fp-2", observed: ["Registration expired last month"] } });
  assert.equal((await snapshot(db)).activities.length, 1);
});

test("Later hides a suggestion until the postponement ends", async () => {
  const { memory, db } = fresh();
  await seedAlert(memory);
  await runIslandAction(db, "u1", { action: "later", activityId: "alert:a1" }, NOW);
  assert.equal((await snapshot(db, NOW + LATER_DELAY_MS - 1)).activities.length, 0);
  assert.equal((await snapshot(db, NOW + LATER_DELAY_MS + 1)).activities.length, 1);
});

test("one account's dismissal never hides another account's suggestion", async () => {
  const { memory, db } = fresh();
  await seedAlert(memory);
  await seedAlert(memory, { user_id: "u2" }, "a2");
  await runIslandAction(db, "u1", { action: "dismiss", activityId: "alert:a1" }, NOW);
  assert.notEqual(dismissalId("u1", "supplier:acme"), dismissalId("u2", "supplier:acme"));
  assert.equal((await snapshot(db, NOW, {}, "u2")).activities.length, 1);
});

test("acting on another account's suggestion is refused as not found", async () => {
  const { memory, db } = fresh();
  await seedAlert(memory, { user_id: "u2" }, "a2");
  for (const action of ["dismiss", "later", "start", "open-evidence"] as const) {
    const result = await runIslandAction(db, "u1", { action, activityId: "alert:a2", evidenceId: "e1" }, NOW);
    assert.equal(result.ok, false, action);
  }
  assert.equal(memory.entries(COLLECTIONS.WORK_TASKS).length, 0);
  assert.equal(memory.entries(COLLECTIONS.ASSISTANT_ISLAND_DISMISSALS).length, 0);
});

test("Start hands the work to the existing task list, keeping facts and guesses apart", async () => {
  const { memory, db } = fresh();
  await seedAlert(memory);
  const result = await runIslandAction(db, "u1", { action: "start", activityId: "alert:a1" }, NOW);
  assert.equal(result.ok, true);
  const tasks = memory.entries(COLLECTIONS.WORK_TASKS);
  assert.equal(tasks.length, 1);
  const task = tasks[0][1].data as { user_id: string; status: string; description: string; tags: string[] };
  assert.equal(task.user_id, "u1");
  assert.equal(task.status, "pending");
  assert.deepEqual(task.tags, ["maria-suggestion"]);
  assert.match(task.description, /Observed:\n- No registration document/);
  assert.match(task.description, /Possible explanations \(not confirmed\):\n- It may have been shared/);
  assert.match(task.description, /Records checked:/);
  assert.equal((await snapshot(db)).activities.length, 0, "started suggestions do not reappear");
});

test("opening evidence rechecks access: allowed, revoked, and gone", async () => {
  const { memory, db } = fresh();
  await seedAlert(memory);
  await put(memory, COLLECTIONS.CHATS, "chat1", { user_id: "u1", participant_ids: ["u1"] });
  const open = () => runIslandAction(db, "u1", { action: "open-evidence", activityId: "alert:a1", evidenceId: "e1" }, NOW);
  assert.deepEqual(await open(), { ok: true, href: "/chat/chat1" });

  await put(memory, COLLECTIONS.CHATS, "chat1", { user_id: "u2", participant_ids: ["u2"] });
  const revoked = await open();
  assert.equal(revoked.ok, false);
  assert.equal(!revoked.ok && revoked.reason, "revoked");
  assert.equal(!revoked.ok && revoked.status, 403);

  await memory.collection(COLLECTIONS.CHATS).doc("chat1").delete();
  assert.equal((await open()).ok, false);

  const unknownEvidence = await runIslandAction(db, "u1", { action: "open-evidence", activityId: "alert:a1", evidenceId: "nope" }, NOW);
  assert.equal(unknownEvidence.ok, false);
});

test("a participant keeps access to a shared conversation", async () => {
  const { memory, db } = fresh();
  await seedAlert(memory);
  await put(memory, COLLECTIONS.CHATS, "chat1", { user_id: "u2", participant_ids: ["u2", "u1"] });
  const result = await runIslandAction(db, "u1", { action: "open-evidence", activityId: "alert:a1", evidenceId: "e1" }, NOW);
  assert.equal(result.ok, true);
});

test("business insights: only important or critical, undismissed, recent ones, with real figures as facts", async () => {
  const { memory, db } = fresh();
  const base = { user_id: "u1", is_dismissed: false, generated_at: iso(-3600_000), summary: "Revenue fell 32% week over week." };
  await put(memory, COLLECTIONS.INSIGHTS, "i1", { ...base, title: "Revenue dropped", severity: "critical", data_snapshot: { previous_total: 1200, current_total: 816, nested: { skip: true } } });
  await put(memory, COLLECTIONS.INSIGHTS, "i2", { ...base, title: "Minor", severity: "info" });
  await put(memory, COLLECTIONS.INSIGHTS, "i3", { ...base, title: "Dismissed", severity: "critical", is_dismissed: true });
  await put(memory, COLLECTIONS.INSIGHTS, "i4", { ...base, title: "Old", severity: "critical", generated_at: iso(-10 * 24 * 3600_000) });
  const { activities } = await snapshot(db);
  assert.deepEqual(activities.map((a) => a.id), ["insight:i1"]);
  assert.deepEqual(activities[0].suggestion?.observed, ["previous total: 1200", "current total: 816"]);
  assert.deepEqual(activities[0].suggestion?.hypotheses, []);
});

test("automation runs: running shows elapsed time without progress, approval waits, old failures disappear", async () => {
  const { memory, db } = fresh();
  const run = { user_id: "u1", task: "Prepare the supplier report", updated_at: iso(-1000) };
  await put(memory, COLLECTIONS.WORK_AUTOMATION_RUNS, "r1", { ...run, status: "running", started_at: iso(-65_000) });
  await put(memory, COLLECTIONS.WORK_AUTOMATION_RUNS, "r2", { ...run, status: "awaiting_approval" });
  await put(memory, COLLECTIONS.WORK_AUTOMATION_RUNS, "r3", { ...run, status: "failed", error: "Portal login failed", finished_at: iso(-10 * 60_000) });
  await put(memory, COLLECTIONS.WORK_AUTOMATION_RUNS, "r4", { ...run, status: "failed", finished_at: iso(-3 * 3600_000), updated_at: iso(-3 * 3600_000) });
  await put(memory, COLLECTIONS.WORK_AUTOMATION_RUNS, "r5", { ...run, status: "completed" });
  await put(memory, COLLECTIONS.WORK_AUTOMATION_RUNS, "r6", { ...run, user_id: "u2", status: "running" });
  const { activities } = await snapshot(db);
  const byId = new Map(activities.map((a) => [a.id, a]));
  assert.deepEqual(Array.from(byId.keys()).sort(), ["work:r1", "work:r2", "work:r3"]);
  assert.equal(byId.get("work:r1")?.progress, undefined);
  assert.equal(byId.get("work:r1")?.clock?.elapsedMs, 65_000);
  assert.equal(byId.get("work:r2")?.kind, "approval");
  assert.equal(byId.get("work:r3")?.status, "failed");
  assert.equal(byId.get("work:r3")?.detail, "Portal login failed");
});

test("calendar: an event in the next hour appears; later or all-day events do not; a failing calendar does not hide the rest", async () => {
  const { memory, db } = fresh();
  await seedAlert(memory);
  const events: CalendarEventLite[] = [
    { id: "e1", title: "Supplier call", startsAt: NOW + 10 * 60_000, link: "https://calendar.google.com/event?eid=1" },
    { id: "e2", title: "Tomorrow", startsAt: NOW + 20 * 3600_000, link: null },
  ];
  const withCalendar = await snapshot(db, NOW, { loadCalendarEvents: async () => events });
  const meeting = withCalendar.activities.find((a) => a.id === "calendar:e1");
  assert.ok(meeting);
  assert.equal(meeting.dueAt, NOW + 10 * 60_000);
  assert.equal(withCalendar.activities.some((a) => a.id === "calendar:e2"), false);

  const warnings: string[] = [];
  const failing = await snapshot(db, NOW, {
    loadCalendarEvents: async () => { throw new Error("401"); },
    warn: (message) => warnings.push(message),
  });
  assert.deepEqual(failing.activities.map((a) => a.id), ["alert:a1"]);
  assert.equal(warnings.length, 1);
});

test("a malformed suggestion cannot reach the island", async () => {
  const { memory, db } = fresh();
  await seedAlert(memory, { suggestion: { key: "k" }, severity: "info" });
  assert.equal((await snapshot(db)).activities.length, 0);
});

test("only a handful of suggestions show at once, newest first", async () => {
  const { memory, db } = fresh();
  for (let i = 0; i < 6; i += 1) {
    await seedAlert(memory, { updated_at: iso(-i * 60_000), suggestion: { ...supplierSuggestion, key: `k${i}`, fingerprint: `f${i}` } }, `a${i}`);
  }
  const { activities } = await snapshot(db);
  assert.deepEqual(activities.map((a) => a.id), ["alert:a0", "alert:a1", "alert:a2"]);
});
