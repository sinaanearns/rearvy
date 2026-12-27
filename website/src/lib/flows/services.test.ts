import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import { FLOW_LIMITS } from "./limits";
import { createNotifyGateway } from "./notify";
import { createSecretStore } from "./secrets";
import { createStateStore } from "./state";
import { createTableStore } from "./tables";

beforeEach(() => {
  process.env.INTEGRATION_ENCRYPTION_KEY = "c".repeat(64);
});

const fresh = () => {
  const mem = new InMemoryFirestore();
  return { mem, db: mem.asFirestore() };
};

// ------------------------------------------------------------------ tables

test("tables: insert, duplicate keys, upsert merge and key lookups", async () => {
  const { db } = fresh();
  const tables = createTableStore(db, "u1");
  const a = await tables.insert("leads", { name: "Ada" }, { key: "ada@x.com" });
  assert.equal(a.key, "ada@x.com");
  await assert.rejects(tables.insert("leads", { name: "Dup" }, { key: "ada@x.com" }), /already exists/);
  const merged = await tables.upsert("leads", "ada@x.com", { status: "won" });
  assert.equal(merged.created, false);
  assert.deepEqual(merged.row.data, { name: "Ada", status: "won" });
  const fetched = await tables.get("leads", "ada@x.com");
  assert.deepEqual(fetched?.data, { name: "Ada", status: "won" });
  assert.equal(await tables.get("leads", "nobody"), null);
  const unkeyed = await tables.insert("leads", { name: "Anon" });
  assert.equal(unkeyed.key, null);
  assert.deepEqual(await tables.list(), [{ name: "leads", rows: 2 }]);
});

test("tables: find filters on nested fields, sorts and limits; update and remove adjust counts", async () => {
  const { db } = fresh();
  const tables = createTableStore(db, "u1");
  for (const [i, status] of ["open", "open", "closed"].entries()) await tables.upsert("deals", `d${i}`, { n: i + 1, status, owner: { team: i === 1 ? "b" : "a" } });
  assert.equal((await tables.find("deals", { status: "open" })).length, 2);
  assert.deepEqual((await tables.find("deals", { "owner.team": "b" })).map((r) => r.key), ["d1"]);
  assert.deepEqual((await tables.find("deals", {}, { sortBy: "n", order: "desc", limit: 2 })).map((r) => r.key), ["d2", "d1"]);
  assert.equal(await tables.update("deals", { status: "open" }, { status: "stale" }), 2);
  assert.equal(await tables.count("deals", { status: "stale" }), 2);
  assert.equal(await tables.remove("deals", { status: "stale" }), 2);
  assert.equal(await tables.count("deals", {}), 1, "the unfiltered count uses the maintained row count");
  assert.deepEqual(await tables.list(), [{ name: "deals", rows: 1 }]);
});

test("tables: users cannot see each other's rows, and names and sizes are validated", async () => {
  const { db } = fresh();
  const alice = createTableStore(db, "alice");
  const bob = createTableStore(db, "bob");
  await alice.upsert("notes", "k", { secret: "alice's" });
  assert.equal(await bob.get("notes", "k"), null);
  assert.deepEqual(await bob.find("notes", {}), []);
  assert.deepEqual(await bob.list(), []);
  await assert.rejects(alice.insert("Bad Name", {}), /not a valid table name/);
  await assert.rejects(alice.insert("big", { text: "x".repeat(FLOW_LIMITS.maxRowBytes + 10) }), /larger than/);
});

test("tables: the per-account table ceiling is enforced", async () => {
  const { db } = fresh();
  const tables = createTableStore(db, "u1");
  for (let i = 0; i < FLOW_LIMITS.maxTablesPerUser; i += 1) await tables.insert(`t${i}`, { i });
  await assert.rejects(tables.insert("one_too_many", {}), /at most 20 tables/);
});

// ------------------------------------------------------------------- state

test("state: variables persist per automation and enforce their ceilings", async () => {
  const { db } = fresh();
  const state = createStateStore(db, "u1", "flow_a");
  assert.deepEqual(await state.variables(), {});
  await state.setVariable("count", 3);
  await state.setVariable("list", [1, 2]);
  assert.deepEqual(await state.variables(), { count: 3, list: [1, 2] });
  await state.deleteVariable("count");
  assert.deepEqual(await state.variables(), { list: [1, 2] });
  assert.deepEqual(await createStateStore(db, "u1", "flow_b").variables(), {}, "another automation has its own state");
  assert.deepEqual(await createStateStore(db, "intruder", "flow_a").variables(), {}, "another user sees nothing");
  await assert.rejects(createStateStore(db, "intruder", "flow_a").setVariable("x", 1), /belongs to someone else/);
  await assert.rejects(state.setVariable("big", "x".repeat(FLOW_LIMITS.maxVariableBytes + 10)), /larger than/);
});

test("state: remembered keys are per scope, de-duplicated and trimmed to the newest", async () => {
  const { db } = fresh();
  const state = createStateStore(db, "u1", "flow_a");
  assert.deepEqual(await state.seen("orders", ["a", "b"]), [false, false]);
  await state.remember("orders", ["a", "b", "a"]);
  assert.deepEqual(await state.seen("orders", ["a", "c", "b"]), [true, false, true]);
  assert.deepEqual(await state.seen("other", ["a"]), [false]);
  const many = Array.from({ length: FLOW_LIMITS.maxSeenKeys + 50 }, (_, i) => `k${i}`);
  await state.remember("bulk", many);
  const [oldest, newest] = await state.seen("bulk", ["k0", `k${many.length - 1}`]);
  assert.equal(oldest, false, "the oldest keys are forgotten first");
  assert.equal(newest, true);
});

// ----------------------------------------------------------------- secrets

test("secrets: encrypted at rest, resolved on demand, capped, and scoped to the owner", async () => {
  const { mem, db } = fresh();
  const secrets = createSecretStore(db, "u1");
  assert.deepEqual(await secrets.set("API_KEY", "value-123"), { created: true });
  assert.deepEqual(await secrets.set("API_KEY", "value-456"), { created: false });
  const raw = mem.read(COLLECTIONS.FLOW_SECRETS, "u1__API_KEY");
  assert.ok(raw && !JSON.stringify(raw).includes("value-456"));
  assert.deepEqual(await secrets.resolve(["API_KEY", "MISSING"]), { API_KEY: "value-456" });
  assert.ok(typeof mem.read(COLLECTIONS.FLOW_SECRETS, "u1__API_KEY")?.last_used_at === "string");
  assert.deepEqual(await secrets.names(), ["API_KEY"]);
  assert.deepEqual(await createSecretStore(db, "u2").resolve(["API_KEY"]), {}, "another user cannot resolve it");
  await assert.rejects(secrets.set("1bad", "x"), /must start with a letter/);
  await assert.rejects(secrets.set("OK", ""), /between 1 and/);
  for (let i = 0; i < 24; i += 1) await secrets.set(`S_${i}`, "v");
  await assert.rejects(secrets.set("ONE_TOO_MANY", "v"), /at most 25 secrets/);
  assert.equal(await secrets.remove("API_KEY"), true);
  assert.equal(await secrets.remove("API_KEY"), false);
});

test("secrets: a deployment without an encryption key refuses to store anything", async () => {
  const { db } = fresh();
  delete process.env.INTEGRATION_ENCRYPTION_KEY;
  await assert.rejects(createSecretStore(db, "u1").set("X", "y"), /Secrets are not configured/);
});

// ------------------------------------------------------------------ notify

const message = (overrides: Record<string, unknown> = {}) => ({
  runId: "run_1",
  flowId: "flow_1",
  flowName: "Digest",
  nodeName: "Tell me",
  title: "Hello",
  message: "Body text",
  severity: "info" as const,
  dedupeKey: "run_1:Tell me:0",
  chatId: null as string | null,
  ...overrides,
});

test("notify: posts into the origin chat when it belongs to the owner, once per dedupe key", async () => {
  const { mem, db } = fresh();
  await db.collection(COLLECTIONS.CHATS).doc("chat_1").set({ user_id: "u1", participant_ids: ["u1"], title: "My chat", updated_at: "2026-01-01T00:00:00.000Z" });
  const notify = createNotifyGateway(db, "u1");
  const first = await notify.send(message({ chatId: "chat_1" }));
  assert.equal(first.delivered, true);
  assert.equal(first.chatId, "chat_1");
  const stored = mem.read(COLLECTIONS.MESSAGES, first.messageId as string);
  assert.equal(stored?.chat_id, "chat_1");
  assert.equal(stored?.role, "assistant");
  assert.match(String(stored?.content), /^\*\*Hello\*\*\n\nBody text/);
  assert.equal((stored?.metadata as { automation: { runId: string } }).automation.runId, "run_1");
  assert.notEqual(mem.read(COLLECTIONS.CHATS, "chat_1")?.updated_at, "2026-01-01T00:00:00.000Z", "the chat is bumped");

  const again = await notify.send(message({ chatId: "chat_1" }));
  assert.equal(again.delivered, false, "a retry does not post twice");
  assert.equal(Object.keys(mem.all(COLLECTIONS.MESSAGES)).length, 1);
});

test("notify: someone else's chat is never written to; a fallback 'Automation updates' chat is used", async () => {
  const { mem, db } = fresh();
  await db.collection(COLLECTIONS.CHATS).doc("their_chat").set({ user_id: "other", participant_ids: ["other"] });
  const notify = createNotifyGateway(db, "u1");
  const sent = await notify.send(message({ chatId: "their_chat" }));
  assert.equal(sent.chatId, "automation_updates_u1");
  assert.equal(mem.read(COLLECTIONS.CHATS, "their_chat")?.user_id, "other");
  assert.equal(Object.values(mem.all(COLLECTIONS.MESSAGES)).filter((m) => m.chat_id === "their_chat").length, 0);
  assert.equal(mem.read(COLLECTIONS.CHATS, "automation_updates_u1")?.title, "Automation updates");
  const second = await notify.send(message({ dedupeKey: "other-key" }));
  assert.equal(second.chatId, "automation_updates_u1");
});

test("notify: the message id is scoped to the user so keys cannot collide across accounts", async () => {
  const { db } = fresh();
  const a = await createNotifyGateway(db, "alice").send(message());
  const b = await createNotifyGateway(db, "bob").send(message());
  assert.notEqual(a.messageId, b.messageId);
  assert.equal(b.delivered, true);
});
