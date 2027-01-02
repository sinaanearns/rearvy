import assert from "node:assert/strict";
import test from "node:test";
import { maybeAutoSaveImportantMemory } from "./auto-memory";
import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { buildSystemPrompt, loadSystemPromptContext } from "@/lib/ai/system-prompt";

test("new private turns see saved preferences and names, shared turns do not", async () => {
  const db = new InMemoryFirestore();
  const owner = { userId: "context-test-owner", adminDb: db.asFirestore() };
  await loadSystemPromptContext(owner);
  for (const userText of ["I prefer comparisons in tables", "Call me Nora"]) {
    assert.ok(await maybeAutoSaveImportantMemory({ ...owner, userText }));
  }
  const context = await loadSystemPromptContext(owner);
  const prompt = buildSystemPrompt({ context, responseMode: "compact" });
  assert.match(prompt, /I prefer comparisons in tables/);
  assert.match(prompt, /Nora/);
  const shared = await loadSystemPromptContext({ ...owner, privateChat: false, accountName: "Nora" });
  assert.equal(shared.personalName, undefined);
  assert.deepEqual(shared.memories, []);
});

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
test("a correction replaces only the matching preference", async () => {
  const db = new InMemoryFirestore();
  const owner = { userId: "correction-owner", adminDb: db.asFirestore() };
  for (const userText of ["I prefer short answers","I prefer tables for comparisons","Actually, I prefer detailed answers"]) {
    assert.ok(await maybeAutoSaveImportantMemory({ ...owner, userText }));
  }
  const text = Object.values(db.all(COLLECTIONS.MEMORIES)).map(row=>row.content);
  assert.deepEqual(text.sort(), ["Actually, I prefer detailed answers","I prefer tables for comparisons"]);
});
