import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";

/**
 * Deployment-wide outreach suppression list stored in Firestore, outside the
 * automation tables so no flow can overwrite it. One document per opted-out
 * address; every outreach send checks this list before sending.
 */

export const OUTREACH_SUPPRESSION_COLLECTION = COLLECTIONS.OUTREACH_SUPPRESSION;

export type SuppressionReason = "unsubscribe" | "bounce" | "complaint" | "manual";

export type SuppressionRecord = {
  /** Lowercased recipient address. */
  email: string;
  /** Campaign the request came from; "*" when the recipient opted out of outreach entirely. */
  campaignTag: string;
  reason: SuppressionReason;
  userId: string | null;
  note: string | null;
  createdAt: string;
};

/** Normalizes an address for storage and comparison. */
export function normalizeEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function isSuppressionReason(value: unknown): value is SuppressionReason {
  return value === "unsubscribe" || value === "bounce" || value === "complaint" || value === "manual";
}

/** True when this address has opted out of all outreach campaigns. */
export function isGloballySuppressed(record: SuppressionRecord): boolean {
  return record.campaignTag === "*";
}

export function recordId(campaignTag: string, email: string): string {
  return `${campaignTag}__${email}`;
}

export async function addSuppression(entry: {
  email: string;
  campaignTag?: string;
  reason?: SuppressionReason;
  userId?: string | null;
  note?: string | null;
}): Promise<SuppressionRecord> {
  const email = normalizeEmail(entry.email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new Error("A valid email address is required for the suppression list.");
  }
  const campaignTag = typeof entry.campaignTag === "string" && entry.campaignTag.trim() ? entry.campaignTag.trim() : "*";
  const now = new Date().toISOString();
  const record: SuppressionRecord = {
    email,
    campaignTag,
    reason: entry.reason ?? "unsubscribe",
    userId: entry.userId ?? null,
    note: entry.note ?? null,
    createdAt: now,
  };
  // Idempotent: a repeat unsubscribe keeps the earliest reason and time.
  await adminDb.collection(OUTREACH_SUPPRESSION_COLLECTION).doc(recordId(campaignTag, email)).set(record, { merge: true });
  return record;
}

/** Every suppression entry that matches this address (per campaign and global). */
export async function findSuppressions(email: string): Promise<SuppressionRecord[]> {
  const address = normalizeEmail(email);
  if (!address) return [];
  const snapshot = await adminDb
    .collection(OUTREACH_SUPPRESSION_COLLECTION)
    .where("email", "==", address)
    .limit(50)
    .get();
  return snapshot.docs.map((doc) => doc.data() as SuppressionRecord);
}

/** True when the address is globally suppressed or suppressed for this campaign. */
export async function isSuppressed(email: string, campaignTag: string): Promise<boolean> {
  const entries = await findSuppressions(email);
  return entries.some((entry) => entry.campaignTag === "*" || entry.campaignTag === campaignTag);
}
