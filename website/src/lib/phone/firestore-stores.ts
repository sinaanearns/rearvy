import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import type { CallRequestRecord, CallRequestStore } from "./approvals";
import type { ConsentRecord, ContactStore, OptOutRecord } from "./contacts";
import type { NumberStore, OwnedNumber } from "./numbers";

/** Firestore stores for the phone layer. Server-only. */

export function createFirestoreNumberStore(db: Firestore): NumberStore {
  const collection = db.collection(COLLECTIONS.ACCOUNT_PHONE_NUMBERS);
  // The document ID is the number itself, so a number can belong to only one business at a time.
  const id = (number: string) => encodeURIComponent(number);
  return {
    async get(number) {
      const snapshot = await collection.doc(id(number)).get();
      return snapshot.exists ? (snapshot.data() as OwnedNumber) : null;
    },
    async listByBusiness(businessId) {
      const snapshot = await collection.where("businessId", "==", businessId).limit(500).get();
      return snapshot.docs.map((doc) => doc.data() as OwnedNumber);
    },
    async listActive() {
      const snapshot = await collection.where("status", "==", "active").limit(2000).get();
      return snapshot.docs.map((doc) => doc.data() as OwnedNumber);
    },
    async save(record) {
      await collection.doc(id(record.number)).set(record);
    },
  };
}

export function createFirestoreContactStore(db: Firestore): ContactStore {
  const consents = db.collection(COLLECTIONS.ACCOUNT_PHONE_CONSENTS);
  const optOuts = db.collection(COLLECTIONS.ACCOUNT_PHONE_OPT_OUTS);
  const id = (businessId: string, number: string) => `${businessId}__${encodeURIComponent(number)}`;
  return {
    async getConsent(businessId, number) {
      const snapshot = await consents.doc(id(businessId, number)).get();
      return snapshot.exists ? (snapshot.data() as ConsentRecord) : null;
    },
    async saveConsent(record) {
      await consents.doc(id(record.businessId, record.number)).set(record);
    },
    async getOptOut(businessId, number) {
      const snapshot = await optOuts.doc(id(businessId, number)).get();
      return snapshot.exists ? (snapshot.data() as OptOutRecord) : null;
    },
    async saveOptOut(record) {
      await optOuts.doc(id(record.businessId, record.number)).set(record);
    },
  };
}

export function createFirestoreCallRequestStore(db: Firestore): CallRequestStore {
  const collection = db.collection(COLLECTIONS.ACCOUNT_PHONE_CALL_REQUESTS);
  return {
    async get(requestId) {
      const snapshot = await collection.doc(requestId).get();
      return snapshot.exists ? (snapshot.data() as CallRequestRecord) : null;
    },
    async listByBusiness(businessId) {
      const snapshot = await collection.where("businessId", "==", businessId).limit(500).get();
      return snapshot.docs.map((doc) => doc.data() as CallRequestRecord);
    },
    async save(record) {
      await collection.doc(record.id).set(record);
    },
  };
}
