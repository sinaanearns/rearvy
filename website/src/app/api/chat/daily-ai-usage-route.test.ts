import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { DecodedIdToken } from "firebase-admin/auth";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { POST } from "./route";

test("real chat handler answers exhausted usage without generation or spending, while ordinary work remains limited", async t => {
  const names = ["FREE_CLOUD_AI_ENABLED", "FREE_CLOUD_AI_USER_DAILY_TOKENS", "FREE_CLOUD_AI_SHARED_DAILY_TOKENS", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "CLAUDE_LINKED_BILLING_ENABLED"];
  const previous = names.map(name => [name, process.env[name]] as const);
  t.after(() => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
  process.env.FREE_CLOUD_AI_ENABLED = "1";
  process.env.FREE_CLOUD_AI_USER_DAILY_TOKENS = "10";
  process.env.FREE_CLOUD_AI_SHARED_DAILY_TOKENS = "25";
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  process.env.CLAUDE_LINKED_BILLING_ENABLED = "false";
  let owner = "usage-test-owner";
  let reads = 0;
  let allowanceWrites = 0;
  const messages: Record<string, unknown>[] = [];
  const doc = (collection: string, key: string) => ({
    key,
    collection,
    get: async () => ({ data: () => collection === COLLECTIONS.CHATS ? { user_id: "usage-test-owner", title: "Usage", participant_ids: [] } : undefined }),
    set: async (value: Record<string, unknown>) => { if (collection === COLLECTIONS.MESSAGES) messages.push(value); },
    update: async () => {},
  });
  t.mock.method(adminAuth, "verifyIdToken", async () => ({ uid: owner }) as DecodedIdToken);
  t.mock.method(adminDb, "collection", ((collection: string) => ({ doc: (key: string) => doc(collection, key) })) as unknown as typeof adminDb.collection);
  t.mock.method(adminDb, "batch", (() => ({
    set: (_ref: unknown, value: Record<string, unknown>) => { messages.push(value); }, update: () => {}, commit: async () => {},
  })) as unknown as typeof adminDb.batch);
  t.mock.method(adminDb, "runTransaction", (async (fn: (tx: unknown) => Promise<unknown>) => fn({
    get: async () => ({ data: () => undefined }),
    getAll: async (...refs: { key: string }[]) => { reads++; return refs.map(() => ({ data: () => ({ tokens: 10 }) })); },
    set: (target?: { collection?: string }) => {
      if (target?.collection !== COLLECTIONS.USER_ACTIVITY_DAYS) {
        allowanceWrites++;
      }
    },
  })) as unknown as typeof adminDb.runTransaction);
  const request = (text: string, aiModel?: string) => new NextRequest("http://localhost/api/chat", {
    method: "POST", headers: { Authorization: "Bearer usage-test-token", "Content-Type": "application/json" },
    body: JSON.stringify({ aiModel, chatId: "usage-chat", timeZone: "Asia/Calcutta", messages: [{ id: "usage-user-message", role: "user", parts: [{ type: "text", text }] }] }),
  });
  for (const question of ["When is my daily reset?", "How much daily token remains?"]) {
    const response = await POST(request(question));
    assert.equal(response.status, 200);
    assert.match(response.headers.get("Content-Type")!, /event-stream/);
    const stream = await response.text();
    assert.match(stream, /0 of 10 daily AI tokens available \(0% left\)/);
    assert.match(stream, /5:30 AM/);
    assert.match(stream, /counts the tokens your chats actually use/);
    assert.match(stream, /"type":"finish"/);
  }
  assert.equal(allowanceWrites, 0);
  assert.equal(reads, 2);
  assert.equal(messages.filter(message => message.role === "user").length, 2, "questions remain in normal chat history");
  assert.equal(messages.filter(message => message.role === "assistant").length, 2);
  const limited = await POST(request("Draft an email to David"));
  assert.equal(limited.status, 429, "other work must not bypass the daily ceiling");
  assert.ok(Number(limited.headers.get("X-Free-AI-Reset")) > 0);
  assert.equal(allowanceWrites, 0);
  const claudeUnavailable = await POST(request("Write a draft", "claude-linked"));
  assert.equal(claudeUnavailable.status, 503);
  assert.match(await claudeUnavailable.text(), /Claude linking is not available/);
  assert.equal(reads, 3, "Claude selection never falls back to Rearvy usage");
  owner = "different-owner";
  const denied = await POST(request("When is my daily reset?"));
  assert.equal(denied.status, 404);
  assert.equal(reads, 3, "an inaccessible chat cannot trigger a balance lookup");
});
