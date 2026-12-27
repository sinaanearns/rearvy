import "server-only";
import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { COMPUTER_TASK_MAX_MS, type ComputerTaskDescriptor } from "./contracts";
export { callComputerModel } from "./models";

export const COMPUTER_SESSIONS = "computer_use_sessions";
export function sessionRef(id: string, db: Firestore = adminDb) {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("Invalid computer session.");
  return db.collection(COMPUTER_SESSIONS).doc(id);
}

export async function createComputerSession(input: { userId: string; chatId: string; projectId: string | null; task: string; requestId: string }, db: Firestore = adminDb): Promise<ComputerTaskDescriptor> {
  const sessionId = createHash("sha256").update(`${input.userId}:${input.chatId}:${input.requestId}`).digest("hex");
  const ref = sessionRef(sessionId, db);
  return db.runTransaction(async transaction => {
    const previous = await transaction.get(ref);
    const chat = await transaction.get(db.collection(COLLECTIONS.CHATS).doc(input.chatId));
    if (chat.data()?.user_id !== input.userId || (chat.data()?.project_id || null) !== input.projectId) {
      throw new Error("Computer use requires a chat owned by the signed-in user.");
    }
    if (previous.exists) return previous.data()!.descriptor as ComputerTaskDescriptor;
    const descriptor = { sessionId, userId: input.userId, chatId: input.chatId, projectId: input.projectId, task: input.task, expiresAt: Date.now() + COMPUTER_TASK_MAX_MS };
    transaction.create(ref, { descriptor, status: "ready", calls: 0, createdAt: new Date().toISOString() });
    return descriptor;
  });
}

export async function getComputerSession(id: string, userId: string, db: Firestore = adminDb) {
  const snapshot = await sessionRef(id, db).get();
  const data = snapshot.data();
  const descriptor = data?.descriptor as ComputerTaskDescriptor | undefined;
  if (!descriptor || descriptor.userId !== userId) throw new Error("Computer session not found.");
  const chat = await db.collection(COLLECTIONS.CHATS).doc(descriptor.chatId).get();
  if (chat.data()?.user_id !== userId || (chat.data()?.project_id || null) !== descriptor.projectId) throw new Error("Computer session access was revoked.");
  return { descriptor, status: data!.status as string };
}

export async function consumeComputerCall(id: string, userId: string, db: Firestore = adminDb) {
  const ref = sessionRef(id, db);
  const daily = db.collection("computer_use_usage").doc(createHash("sha256").update(`${userId}:${new Date().toISOString().slice(0, 10)}`).digest("hex"));
  await db.runTransaction(async tx => {
    const [session, usage] = await Promise.all([tx.get(ref), tx.get(daily)]);
    const data = session.data();
    if (data?.descriptor?.userId !== userId || data.descriptor.expiresAt <= Date.now() || data.status !== "running") throw new Error("Computer session expired or ended.");
    if ((data.calls || 0) >= 600 || (usage.data()?.calls || 0) >= 1200) throw new Error("Computer-use model limit reached.");
    tx.update(ref, { calls: (data.calls || 0) + 1 });
    tx.set(daily, { calls: (usage.data()?.calls || 0) + 1, expiresAt: new Date(Date.now() + 2 * 86400_000) });
  });
}
