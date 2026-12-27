import type { Firestore } from "firebase-admin/firestore";

import { normalizeRearvyDisplayText } from "@/lib/brand-display";
import { COLLECTIONS } from "@/lib/firebase/schema";

/**
 * One Rearvy account per person. A business is added to that account rather
 * than created as a second sign-up: the owner signs in (or signs up) the
 * normal way, names their business once, and the same account is marked as a
 * business. Nothing about their plan, credits or existing data changes.
 */

export class BusinessAccountError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "BusinessAccountError";
  }
}

const MAX_BUSINESS_NAME = 120;

export function normalizeBusinessName(input: unknown) {
  const name = normalizeRearvyDisplayText(input)?.trim().replace(/\s+/g, " ") ?? "";
  if (name.length < 2 || name.length > MAX_BUSINESS_NAME || /[\u0000-\u001f]/.test(name)) {
    throw new BusinessAccountError("Enter your business name (2 to 120 characters).");
  }
  return name;
}

export type BusinessAccountState = {
  isBusiness: boolean;
  businessName: string | null;
};

export async function readBusinessAccount(db: Firestore, userId: string): Promise<BusinessAccountState> {
  const snapshot = await db.collection(COLLECTIONS.PROFILES).doc(userId).get();
  const data = snapshot.data();
  return {
    isBusiness: data?.account_kind === "business",
    businessName: typeof data?.business_name === "string" && data.business_name ? data.business_name : null,
  };
}

/**
 * Marks the signed-in user's own account as a business. Safe to call again:
 * it renames the business and keeps any onboarding progress already made.
 */
export async function addBusinessToAccount(
  db: Firestore,
  userId: string,
  input: { businessName: unknown; email?: string | null; now?: Date }
): Promise<BusinessAccountState> {
  const businessName = normalizeBusinessName(input.businessName);
  const reference = db.collection(COLLECTIONS.PROFILES).doc(userId);
  const now = input.now ?? new Date();
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const existing = snapshot.data() ?? {};
    transaction.set(
      reference,
      {
        account_kind: "business",
        business_name: businessName,
        business_type: typeof existing.business_type === "string" ? existing.business_type : "other",
        business_onboarding_status:
          typeof existing.business_onboarding_status === "string"
            ? existing.business_onboarding_status
            : "pending",
        ...(snapshot.exists ? {} : { email: input.email ?? null, created_at: now }),
        updated_at: now,
      },
      { merge: true }
    );
  });
  return { isBusiness: true, businessName };
}
