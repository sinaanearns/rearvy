import assert from "node:assert/strict";
import test from "node:test";

import { extractAutoMemoryCandidate, readPromptMemoryCandidates, saveMemoryRecord } from "./memory-store";
import { InMemoryFirestore } from "./work/agent/in-memory-firestore";
import { COLLECTIONS } from "./firebase/schema";

test("lasting facts about the user and their business are kept", () => {
  for (const [text, tag] of [
    ["My name is Priya and I'm the founder of Bloom", "identity"],
    ["Remember that our invoices go out on the 1st", "explicit-memory"],
    ["I prefer short answers", "preference"],
    ["Our client Acme can be reached at dana@acme.com", "contact"],
    ["My accountant is Raj", "contact"],
    ["Our company sells handmade candles", "business"],
    ["We're a small design agency", "business"],
  ] as const) {
    const candidate = extractAutoMemoryCandidate(text);
    assert.ok(candidate, text);
    assert.ok(candidate.tags.includes(tag), `${text} -> ${candidate.tags.join(",")}`);
  }
});

test("one-off contacts, generic urgency and secrets are not automatic memories", () => {
  for (const text of [
    "Send an email to dana@acme.com", "Please call +91 9876543210",
    "Can you email my accountant at raj@acme.com", "Important: open the homepage",
    "Remember my password: hunter2", "My API key is sk-abcdefghijklmnopqrstuvwxyz",
    "Remember sk-abcdefghijklmnopqrstuvwxyz", "Remember https://admin:hunter2@example.com",
    "dana@acme.com",
  ]) assert.equal(extractAutoMemoryCandidate(text), null, text);
});

test("concurrent duplicate memories share one document and preserve project and tenant scope", async () => {
  const db = new InMemoryFirestore();
  const input = { adminDb: db.asFirestore(), userId: "owner", content: "I prefer short answers", memoryType: "preference" as const, importance: 7, tags: ["preference"] };
  const results = await Promise.all([saveMemoryRecord(input), saveMemoryRecord({ ...input, content: "I PREFER short answers" })]);
  assert.equal(results[0].id, results[1].id);
  assert.equal(Object.keys(db.all(COLLECTIONS.MEMORIES)).length, 1);
  const before = db.all(COLLECTIONS.MEMORIES);
  await saveMemoryRecord(input);
  assert.deepEqual(db.all(COLLECTIONS.MEMORIES), before);
  await saveMemoryRecord({ ...input, userId: "other" });
  await saveMemoryRecord({ ...input, projectId: "project" });
  assert.equal(Object.keys(db.all(COLLECTIONS.MEMORIES)).length, 3);
});

test("exact legacy duplicates are reused and credential writes are rejected", async () => {
  const db = new InMemoryFirestore();
  await db.collection(COLLECTIONS.MEMORIES).doc("old").set({ user_id: "owner", content: "I prefer short answers", importance: 5, tags: [], is_active: true });
  const result = await saveMemoryRecord({ adminDb: db.asFirestore(), userId: "owner", content: "I prefer short answers", memoryType: "preference", importance: 7 });
  assert.equal(result.id, "old");
  assert.equal(Object.keys(db.all(COLLECTIONS.MEMORIES)).length, 1);
  await assert.rejects(saveMemoryRecord({ adminDb: db.asFirestore(), userId: "owner", content: "password: hunter2", memoryType: "context" }), /encrypted credential store/);
});

test("prompt memory retrieval is bounded and excludes another owner's records", async () => {
  const db = new InMemoryFirestore();
  for (let i = 0; i < 75; i++) await db.collection(COLLECTIONS.MEMORIES).doc(`m${i}`).set({ user_id: "owner", content: `Fact ${i}`, importance: i, is_active: true });
  await db.collection(COLLECTIONS.MEMORIES).doc("foreign").set({ user_id: "other", importance: 999 });
  await db.collection(COLLECTIONS.MEMORIES).doc("archived").set({ user_id: "owner", importance: 999, is_active: false });
  const snapshot = await readPromptMemoryCandidates(db.asFirestore(), "owner");
  assert.equal(snapshot.docs.length, 50);
  assert.ok(snapshot.docs.every((doc) => doc.data().user_id === "owner"));
  assert.ok(snapshot.docs.every((doc) => doc.data().is_active === true));
});

test("ordinary requests that merely mention an email, meeting or the business are not remembered", () => {
  for (const text of [
    "What do you see on my screen right now?",
    "Close the assistant.",
    "Send an email to David about Thursday",
    "Schedule a meeting with Maya tomorrow",
    "Research competitor pricing for me",
    "How is my business doing this week?",
    "What is the free allowance?",
  ]) {
    assert.equal(extractAutoMemoryCandidate(text), null, text);
  }
});

test("prompt memory candidates are cached briefly per user, and fresh reads or writes bypass the cache", async () => {
  const { readPromptMemoryCandidates, invalidatePromptMemoryCandidates } = await import("./memory-store");
  let reads = 0;
  const query = { where: () => query, orderBy: () => query, limit: () => query, get: async () => { reads += 1; return { docs: [] }; } };
  const db = { collection: () => query } as never;
  invalidatePromptMemoryCandidates("cache-user");
  await readPromptMemoryCandidates(db, "cache-user");
  await readPromptMemoryCandidates(db, "cache-user");
  assert.equal(reads, 1, "the second read within the window comes from the cache");
  await readPromptMemoryCandidates(db, "cache-user", { fresh: true });
  assert.equal(reads, 2, "a fresh read goes to Firestore");
  invalidatePromptMemoryCandidates("cache-user");
  await readPromptMemoryCandidates(db, "cache-user");
  assert.equal(reads, 3, "a write clears the cache");
  await readPromptMemoryCandidates(db, "someone-else");
  assert.equal(reads, 4, "each user has their own entry");
});
