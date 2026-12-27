import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import type { AssistantRecord, CombineSnapshot } from "./assistants";
import type { AssistantStore } from "./assistant-service";

/** Firestore implementation of the assistants store. Server-only. */
export function createFirestoreAssistantStore(db: Firestore): AssistantStore {
  const assistants = db.collection(COLLECTIONS.ACCOUNT_ASSISTANTS);
  const snapshots = db.collection(COLLECTIONS.ACCOUNT_ASSISTANT_SNAPSHOTS);

  return {
    async getAssistant(id) {
      const snapshot = await assistants.doc(id).get();
      return snapshot.exists ? (snapshot.data() as AssistantRecord) : null;
    },
    async listAssistants(businessId) {
      const snapshot = await assistants.where("businessId", "==", businessId).limit(1000).get();
      return snapshot.docs.map((doc) => doc.data() as AssistantRecord);
    },
    async saveAssistant(assistant) {
      await assistants.doc(assistant.id).set(assistant);
    },
    async deleteAssistant(id) {
      await assistants.doc(id).delete();
    },
    async saveBatch({ assistants: records, snapshot, deleteSnapshotId }) {
      const batch = db.batch();
      for (const record of records) batch.set(assistants.doc(record.id), record);
      if (snapshot) batch.set(snapshots.doc(snapshot.id), snapshot);
      if (deleteSnapshotId) batch.delete(snapshots.doc(deleteSnapshotId));
      await batch.commit();
    },
    async getSnapshot(id) {
      const snapshot = await snapshots.doc(id).get();
      return snapshot.exists ? (snapshot.data() as CombineSnapshot) : null;
    },
  };
}
