import test from "node:test";
import assert from "node:assert/strict";
import type { Firestore } from "firebase-admin/firestore";
import { createComputerSession, getComputerSession, consumeComputerCall } from "./server";
import { COLLECTIONS } from "@/lib/firebase/schema";

function database() {
  const records = new Map<string, Record<string, any>>();
  const ref = (key: string) => ({ key, get: async () => ({ exists: records.has(key), data: () => records.get(key) }) });
  const db = {
    collection: (name: string) => ({ doc: (id: string) => ref(`${name}/${id}`) }),
    runTransaction: async (operation: (tx: any) => Promise<any>) => operation({
      get: (doc: ReturnType<typeof ref>) => doc.get(),
      create: (doc: ReturnType<typeof ref>, data: Record<string, any>) => { assert.equal(records.has(doc.key), false); records.set(doc.key, data); },
      update: (doc: ReturnType<typeof ref>, data: Record<string, any>) => records.set(doc.key, { ...records.get(doc.key), ...data }),
      set: (doc: ReturnType<typeof ref>, data: Record<string, any>) => records.set(doc.key, data),
    }),
  } as unknown as Firestore;
  records.set(`${COLLECTIONS.CHATS}/chat`, { user_id: "user", project_id: "workspace" });
  return { records, db };
}
const input = { userId: "user", chatId: "chat", projectId: "workspace", task: "Open Notepad", requestId: "request" };
test("session creation deduplicates and binds chat and workspace ownership", async () => {
  const { records, db } = database();
  const first = await createComputerSession(input, db);
  assert.deepEqual(await createComputerSession(input, db), first);
  await assert.rejects(createComputerSession({ ...input, userId: "other" }, db), /owned/);
  await assert.rejects(createComputerSession({ ...input, projectId: "other" }, db), /owned/);
  await assert.rejects(getComputerSession(first.sessionId, "other", db), /not found/);
  records.set(`${COLLECTIONS.CHATS}/chat`, { user_id: "new-owner", project_id: "workspace" });
  await assert.rejects(getComputerSession(first.sessionId, "user", db), /revoked/);
  await assert.rejects(createComputerSession(input, db), /owned/);
});
test("model budget rejects unclaimed, cross-user, expired and exhausted sessions", async () => {
  const { records, db } = database();
  const task = await createComputerSession(input, db);
  const record = records.get(`computer_use_sessions/${task.sessionId}`)!;
  await assert.rejects(consumeComputerCall(task.sessionId, "user", db), /ended/);
  record.status = "running";
  await consumeComputerCall(task.sessionId, "user", db);
  assert.equal(records.get(`computer_use_sessions/${task.sessionId}`)!.calls, 1);
  await assert.rejects(consumeComputerCall(task.sessionId, "other", db), /ended/);
  records.get(`computer_use_sessions/${task.sessionId}`)!.calls = 600;
  await assert.rejects(consumeComputerCall(task.sessionId, "user", db), /limit/);
  task.expiresAt = 0;
  await assert.rejects(consumeComputerCall(task.sessionId, "user", db), /expired/);
});
