import assert from "node:assert/strict";
import test from "node:test";
import { WorkDisplayReadCache, workDisplayReads } from "./display-read-cache";
import { InMemoryFirestore } from "./agent/in-memory-firestore";
import { saveAgentUserMessage } from "./agent/agent-conversation";

test("simultaneous views share reads, isolated by owner, worker, database and expiry", async () => {
  let now = 0;
  let reads = 0;
  const cache = new WorkDisplayReadCache(5_000, () => now);
  const db = new InMemoryFirestore().asFirestore();
  const load = async () => ++reads;
  assert.deepEqual(await Promise.all([cache.read(db, "owner", ["live", "a"], load), cache.read(db, "owner", ["live", "a"], load)]), [1, 1]);
  assert.equal(await cache.read(db, "other", ["live", "a"], load), 2);
  assert.equal(await cache.read(db, "owner", ["live", "b"], load), 3);
  assert.equal(await cache.read(new InMemoryFirestore().asFirestore(), "owner", ["live", "a"], load), 4);
  now = 5_000;
  assert.equal(await cache.read(db, "owner", ["live", "a"], load), 5);
});

test("saved messages invalidate display data for their owner without evicting another owner", async () => {
  const db = new InMemoryFirestore().asFirestore();
  await workDisplayReads.read(db, "owner", ["conversation", "a"], async () => "before");
  await workDisplayReads.read(db, "other", ["conversation", "a"], async () => "other");
  await saveAgentUserMessage(db, "owner", { clientId: "a7e90945-0668-43bb-b28d-25c0205bf05e", text: "Hello", coworkerId: "a" });
  assert.equal(await workDisplayReads.read(db, "owner", ["conversation", "a"], async () => "after"), "after");
  assert.equal(await workDisplayReads.read(db, "other", ["conversation", "a"], async () => "wrong"), "other");
});
