import { FieldValue, type Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import type {
  BusinessRecord,
  BusinessRole,
  BusinessStore,
  InviteRecord,
  MemberRecord,
} from "./service";

/** Firestore implementation of the business accounts store. Server-only. */
export function createFirestoreBusinessStore(db: Firestore): BusinessStore {
  const businesses = db.collection(COLLECTIONS.ACCOUNT_BUSINESSES);
  const invites = db.collection(COLLECTIONS.ACCOUNT_INVITES);
  const members = db.collection(COLLECTIONS.ACCOUNT_MEMBERS);

  return {
    async createBusiness(business) {
      try {
        await businesses.doc(business.id).create(business);
        return true;
      } catch (error) {
        // 6 = ALREADY_EXISTS
        if ((error as { code?: number }).code === 6) return false;
        throw error;
      }
    },
    async getBusiness(id) {
      const snapshot = await businesses.doc(id).get();
      return snapshot.exists ? (snapshot.data() as BusinessRecord) : null;
    },
    async listBusinesses() {
      const snapshot = await businesses.orderBy("createdAt", "desc").limit(500).get();
      return snapshot.docs.map((doc) => doc.data() as BusinessRecord);
    },
    async saveInvite(invite) {
      await invites.doc(invite.id).set(invite);
    },
    async getInvite(id) {
      const snapshot = await invites.doc(id).get();
      return snapshot.exists ? (snapshot.data() as InviteRecord) : null;
    },
    async listInvites(businessId) {
      const snapshot = await invites.where("businessId", "==", businessId).limit(100).get();
      return snapshot.docs.map((doc) => doc.data() as InviteRecord);
    },
    async revokePendingInvites(businessId: string, role: BusinessRole) {
      const snapshot = await invites
        .where("businessId", "==", businessId)
        .where("status", "==", "pending")
        .limit(100)
        .get();
      const pending = snapshot.docs.filter((doc) => (doc.data() as InviteRecord).role === role);
      if (pending.length === 0) return 0;
      const batch = db.batch();
      for (const doc of pending) batch.update(doc.ref, { status: "revoked" });
      await batch.commit();
      return pending.length;
    },
    async consumeInvite(inviteId, member: MemberRecord, now) {
      return db.runTransaction(async (transaction) => {
        const inviteRef = invites.doc(inviteId);
        const memberRef = members.doc(member.id);
        const [inviteSnapshot, memberSnapshot] = await Promise.all([
          transaction.get(inviteRef),
          transaction.get(memberRef),
        ]);
        const invite = inviteSnapshot.data() as InviteRecord | undefined;
        if (!invite || invite.status !== "pending" || Date.parse(invite.expiresAt) <= now.getTime()) {
          return "invite-unavailable" as const;
        }
        if (memberSnapshot.exists) return "name-taken" as const;
        transaction.update(inviteRef, {
          status: "consumed",
          consumedAt: now.toISOString(),
          consumedBy: member.id,
        });
        transaction.create(memberRef, member);
        return "ok" as const;
      });
    },
    async restoreInvite(inviteId, memberId) {
      const batch = db.batch();
      batch.update(invites.doc(inviteId), { status: "pending", consumedAt: null, consumedBy: null });
      batch.delete(members.doc(memberId));
      await batch.commit();
    },
    async attachMemberUid(memberId, uid) {
      await members.doc(memberId).update({ uid });
    },
    async createMember(member) {
      try {
        await members.doc(member.id).create(member);
        return true;
      } catch (error) {
        if ((error as { code?: number }).code === 6) return false;
        throw error;
      }
    },
    async getMember(id) {
      const snapshot = await members.doc(id).get();
      return snapshot.exists ? (snapshot.data() as MemberRecord) : null;
    },
    async listMembers(businessId) {
      const snapshot = await members.where("businessId", "==", businessId).limit(1000).get();
      return snapshot.docs.map((doc) => doc.data() as MemberRecord);
    },
    async setMemberStatus(id, status) {
      await members.doc(id).update({ status });
    },
    async setBusinessCapture(id, capture, updatedAt) {
      await businesses.doc(id).update({ capture, updatedAt });
    },
    async setMemberCapture(id, capture) {
      await members.doc(id).update({ capture });
    },
    async setMemberPhone(id, phone) {
      await members.doc(id).update({ phone: phone === null ? FieldValue.delete() : phone });
    },
    async setSmsCampaignRegistered(id, registered, updatedAt) {
      await businesses.doc(id).update({ smsCampaignRegistered: registered, updatedAt });
    },
    async setBusinessPhoneCountries(id, countries, updatedAt) {
      await businesses.doc(id).update({ phoneCountries: countries, updatedAt });
    },
    async setBusinessCaps(id, caps, updatedAt) {
      await businesses.doc(id).update({ caps, updatedAt });
    },
  };
}
