import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import type { CallStore } from "./call-flow";
import type { ConversationState } from "./conversation";

/** Firestore store for live phone conversations and their transcripts. Server-only. */
export function createFirestoreCallStore(db: Firestore): CallStore {
  const collection = db.collection(COLLECTIONS.ACCOUNT_PHONE_CALLS);
  return {
    async get(id) {
      const snapshot = await collection.doc(id).get();
      return snapshot.exists ? (snapshot.data() as ConversationState) : null;
    },
    async save(state) {
      await collection.doc(state.id).set(state);
    },
    async listRecent(businessId, limit) {
      const snapshot = await collection.where("businessId", "==", businessId).limit(200).get();
      return snapshot.docs
        .map((doc) => doc.data() as ConversationState)
        .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
        .slice(0, limit);
    },
    async deleteStartedBefore(cutoff) {
      let removed = 0;
      // Bounded batches so one pass never runs away.
      for (let round = 0; round < 10; round += 1) {
        const snapshot = await collection.where("startedAt", "<", cutoff.toISOString()).limit(400).get();
        if (snapshot.empty) break;
        const batch = db.batch();
        snapshot.docs.forEach((doc) => batch.delete(doc.ref));
        await batch.commit();
        removed += snapshot.size;
        if (snapshot.size < 400) break;
      }
      return removed;
    },
  };
}
