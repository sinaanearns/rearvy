import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import { findMemoriesToForget, forgetMemoriesById } from "./forget-memories";

async function seed() {
  const db = new InMemoryFirestore().asFirestore();
  const rows: Array<[string, string, string, Record<string, unknown>]> = [
    ["m1", "alice", "Lives at 12 Oak Street, Leeds", { tags: ["address"] }],
    ["m2", "alice", "Old address: 4 Elm Road, York", { tags: ["address"] }],
    ["m3", "alice", "Prefers morning meetings", {}],
    ["m4", "bob", "Lives at 99 Pine Avenue", { tags: ["address"] }],
    ["m5", "alice", "Allergic to peanuts", { is_active: false }],
  ];
  for (const [id, user, content, extra] of rows) {
    await db.collection(COLLECTIONS.MEMORIES).doc(id).set({ id, user_id: user, content, memory_type: "fact", is_active: true, ...extra });
  }
  return db;
}

test("finding shows matches without deleting anything, and only the asker's own", async () => {
  const db = await seed();
  const found = await findMemoriesToForget(db, "alice", "address");
  assert.deepEqual(found.map((memory) => memory.id).sort(), ["m1", "m2"], "bob's address is not alice's to see");
  assert.deepEqual((await findMemoriesToForget(db, "alice", "elm york")).map((memory) => memory.id), ["m2"], "every word must match");
  assert.deepEqual(await findMemoriesToForget(db, "alice", "peanuts"), [], "inactive memories are not offered");
  assert.deepEqual(await findMemoriesToForget(db, "alice", "   "), []);
  assert.deepEqual(await findMemoriesToForget(db, "alice", "a"), [], "one-letter words match everything and are ignored");
  assert.equal((await db.collection(COLLECTIONS.MEMORIES).doc("m1").get()).exists, true);
});

test("forgetting deletes exactly the confirmed ids and never another owner's memory", async () => {
  const db = await seed();
  const result = await forgetMemoriesById(db, "alice", ["m2", "m4", "nope", "m2"]);
  assert.deepEqual(result, { forgotten: 1, skipped: 2 });
  assert.equal((await db.collection(COLLECTIONS.MEMORIES).doc("m2").get()).exists, false);
  assert.equal((await db.collection(COLLECTIONS.MEMORIES).doc("m4").get()).exists, true, "bob's memory survives");
  assert.equal((await db.collection(COLLECTIONS.MEMORIES).doc("m1").get()).exists, true, "unconfirmed matches survive");
});

test("one call cannot wipe more than a small batch", async () => {
  const db = new InMemoryFirestore().asFirestore();
  for (let index = 0; index < 40; index += 1) {
    await db.collection(COLLECTIONS.MEMORIES).doc(`m${index}`).set({ user_id: "alice", content: `fact ${index}`, is_active: true });
  }
  const ids = Array.from({ length: 40 }, (_, index) => `m${index}`);
  assert.equal((await forgetMemoriesById(db, "alice", ids)).forgotten, 25);
});
