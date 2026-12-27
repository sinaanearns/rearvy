import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { applySpend, emptyUsage, type UsageDocument, type UsageStore } from "./usage";

/** Firestore usage ledger: one document per business per month, updated in a transaction. Server-only. */
export function createFirestoreUsageStore(db: Firestore): UsageStore {
  const collection = db.collection(COLLECTIONS.ACCOUNT_USAGE);
  const documentFor = (businessId: string, month: string) => collection.doc(`${businessId}__${month}`);

  return {
    async read(businessId, month) {
      const snapshot = await documentFor(businessId, month).get();
      return snapshot.exists ? { ...emptyUsage(), ...(snapshot.data() as UsageDocument) } : emptyUsage();
    },

    async reserve({ businessId, month, day, assistantId, decide }) {
      const reference = documentFor(businessId, month);
      return db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(reference);
        const usage: UsageDocument = snapshot.exists ? { ...emptyUsage(), ...(snapshot.data() as UsageDocument) } : emptyUsage();
        const request = decide(usage);
        if (!request) return false;
        applySpend(usage, request, day, assistantId);
        transaction.set(reference, usage);
        return true;
      });
    },
  };
}
