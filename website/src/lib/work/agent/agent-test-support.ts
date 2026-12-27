import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";

/**
 * Test-only account seeding. It goes through the public Firestore API, so it
 * works against any in-memory fake as well as the emulator, and it exercises
 * the real entitlement resolution rather than bypassing it.
 */

/** Marks accounts as invited beta members: sponsored, metered, one task at a time. */
export async function seedBetaInvites(db: Firestore, ...userIds: string[]) {
  for (const userId of userIds) {
    await db.collection(COLLECTIONS.WORK_AGENT_INVITES).doc(userId).set({
      user_id: userId,
      status: "active",
      invited_at: "2026-09-01T00:00:00.000Z",
      updated_at: "2026-09-01T00:00:00.000Z",
    });
  }
}

/** Marks accounts as paying: not drawn from the sponsored pool. */
export async function seedPaidAccounts(db: Firestore, ...userIds: string[]) {
  for (const userId of userIds) {
    await db.collection(COLLECTIONS.PROFILES).doc(userId).set({
      plan: "pro",
    });
  }
}
