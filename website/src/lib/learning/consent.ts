import type { Firestore } from "firebase-admin/firestore";

import { writeReceipt } from "@/lib/data-lifecycle/receipts";
import { COLLECTIONS } from "@/lib/firebase/schema";
import type { TenantContext } from "@/lib/tenancy/context";

/**
 * Permission to learn. Rearvy only keeps, exports or trains on approved examples for a company whose owner has
 * switched learning on, and switching it off removes every example at once. Off is the default.
 */

export type LearningConsent = {
  tenant_id: string;
  enabled: boolean;
  updated_by: string | null;
  updated_at: string | null;
};

export class LearningError extends Error {
  constructor(
    message: string,
    readonly code: "consent_off" | "forbidden" | "invalid" | "not_found" | "too_many" | "secret",
    readonly status: 400 | 403 | 404 | 409 | 422 = 400
  ) {
    super(message);
    this.name = "LearningError";
  }
}

const reference = (db: Firestore, tenantId: string) => db.collection(COLLECTIONS.LEARNING_CONSENT).doc(tenantId);

export async function getLearningConsent(db: Firestore, tenantId: string): Promise<LearningConsent> {
  const snapshot = await reference(db, tenantId).get();
  const data = snapshot.data() as Partial<LearningConsent> | undefined;
  return {
    tenant_id: tenantId,
    enabled: snapshot.exists && data?.enabled === true,
    updated_by: data?.updated_by ?? null,
    updated_at: data?.updated_at ?? null,
  };
}

/**
 * Only the owner decides. Turning learning OFF deletes every approved example for the company (a receipt records
 * how many) so nothing is left to export; anything already trained is switched off by the training registry the
 * next time it syncs, because its examples no longer exist.
 */
export async function setLearningConsent(
  db: Firestore,
  tenant: TenantContext,
  enabled: boolean
): Promise<{ consent: LearningConsent; examplesDeleted: number; receiptCode: string | null }> {
  if (tenant.role !== "owner") throw new LearningError("Only the business owner can change this.", "forbidden", 403);
  const now = new Date().toISOString();
  let examplesDeleted = 0;
  let receiptCode: string | null = null;
  if (!enabled) {
    const examples = await db.collection(COLLECTIONS.LEARNING_EXAMPLES).where("tenant_id", "==", tenant.tenantId).get();
    for (let offset = 0; offset < examples.docs.length; offset += 400) {
      const batch = db.batch();
      examples.docs.slice(offset, offset + 400).forEach((doc) => batch.delete(doc.ref));
      await batch.commit();
    }
    examplesDeleted = examples.docs.length;
    if (examplesDeleted > 0) {
      receiptCode = (
        await writeReceipt(db, { tenantId: tenant.tenantId, userId: tenant.userId, kind: "learning_examples", action: "deleted", subject: "all", counts: { examples: examplesDeleted } })
      ).code;
    }
  }
  await reference(db, tenant.tenantId).set({ tenant_id: tenant.tenantId, enabled, updated_by: tenant.userId, updated_at: now });
  return { consent: await getLearningConsent(db, tenant.tenantId), examplesDeleted, receiptCode };
}
