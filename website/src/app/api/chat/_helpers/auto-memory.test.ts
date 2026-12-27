import assert from "node:assert/strict";
import test from "node:test";
import { maybeAutoSaveImportantMemory } from "./auto-memory";
import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import { COLLECTIONS } from "@/lib/firebase/schema";

test("software statements no longer create a device-software profile record", async () => {
  const db = new InMemoryFirestore();
  await maybeAutoSaveImportantMemory({ adminDb: db.asFirestore(), userId: "owner", userText: "My code editor is VS Code." });
  assert.equal(db.all(COLLECTIONS.MEMORIES)["owner_device-software"], undefined);
});

test("a lasting fact is saved once while a question stores nothing", async () => {
  const db = new InMemoryFirestore();
  await maybeAutoSaveImportantMemory({ adminDb: db.asFirestore(), userId: "owner", userText: "What is VS Code?" });
  assert.equal(Object.keys(db.all(COLLECTIONS.MEMORIES)).length, 0);
  const input = { adminDb: db.asFirestore(), userId: "owner", userText: "My name is Priya." };
  await maybeAutoSaveImportantMemory(input);
  const stored = db.all(COLLECTIONS.MEMORIES);
  assert.equal(Object.keys(stored).length, 1);
  await maybeAutoSaveImportantMemory(input);
  assert.deepEqual(db.all(COLLECTIONS.MEMORIES), stored);
});
