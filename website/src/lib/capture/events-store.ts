import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import type { StoredCaptureEvent } from "./ingest";

/** Firestore store for uploaded capture events. Server-only. */
export function createFirestoreCaptureStore(db: Firestore) {
  const events = db.collection(COLLECTIONS.ACCOUNT_CAPTURE_EVENTS);
  return {
    /**
     * Saves events idempotently. The document ID combines the member and the
     * device's event ID, so a retried upload overwrites rather than duplicates,
     * and one person can never overwrite another's events with a chosen ID.
     */
    async saveEvents(batchOfEvents: StoredCaptureEvent[]): Promise<void> {
      if (batchOfEvents.length === 0) return;
      const batch = db.batch();
      for (const event of batchOfEvents) {
        batch.set(events.doc(`${event.memberId}__${event.id}`), event);
      }
      await batch.commit();
    },

    async listEvents(memberId: string, limit = 500): Promise<StoredCaptureEvent[]> {
      const snapshot = await events.where("memberId", "==", memberId).limit(limit).get();
      return snapshot.docs.map((doc) => doc.data() as StoredCaptureEvent);
    },

    async deleteEvents(memberId: string, ids: string[]): Promise<void> {
      for (let index = 0; index < ids.length; index += 400) {
        const batch = db.batch();
        for (const id of ids.slice(index, index + 400)) batch.delete(events.doc(`${memberId}__${id}`));
        await batch.commit();
      }
    },
  };
}
