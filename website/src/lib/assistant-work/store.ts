import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import type { TaskRecord, TaskStore } from "./tasks";

/** Firestore store for the assistants' tasks. Server-only; the rules deny every client. */
export function createFirestoreTaskStore(db: Firestore): TaskStore {
  const collection = db.collection(COLLECTIONS.ACCOUNT_ASSISTANT_TASKS);
  return {
    async get(id) {
      const snapshot = await collection.doc(id).get();
      return snapshot.exists ? (snapshot.data() as TaskRecord) : null;
    },
    async save(task) {
      await collection.doc(task.id).set(task);
    },
    async listByBusiness(businessId, limit) {
      const snapshot = await collection.where("businessId", "==", businessId).limit(Math.min(limit, 400)).get();
      return snapshot.docs.map((doc) => doc.data() as TaskRecord);
    },
    async listAwaitingReview() {
      const snapshot = await collection.where("status", "==", "done-awaiting-review").limit(500).get();
      return snapshot.docs.map((doc) => doc.data() as TaskRecord);
    },
  };
}
