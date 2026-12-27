import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";

/**
 * A receipt says that something was deleted or replaced, by whom and when, and how many derived items went with
 * it. It never holds the content: the subject is only a salted hash, so a receipt proves a deletion without
 * keeping what was deleted.
 */

export type ReceiptKind = "knowledge_document" | "company_fact" | "memory" | "learning_example" | "learning_examples";
export type ReceiptAction = "deleted" | "replaced";

export type DataReceipt = {
  id: string;
  /** Short code the person can quote, for example RCPT-3F9A1C2B. */
  code: string;
  tenant_id: string;
  /** Who did it. */
  user_id: string;
  kind: ReceiptKind;
  action: ReceiptAction;
  /** sha256(tenant + subject), first 16 hex characters. */
  subject_hash: string;
  /** What went with it, for example { chunks: 12, memories: 1 }. */
  counts: Record<string, number>;
  at: string;
};

export function subjectHash(tenantId: string, subject: string): string {
  return createHash("sha256").update(`${tenantId}\u0000${subject}`, "utf8").digest("hex").slice(0, 16);
}

export const receiptCode = (id: string) => `RCPT-${createHash("sha256").update(id, "utf8").digest("hex").slice(0, 8).toUpperCase()}`;

export async function writeReceipt(
  db: Firestore,
  input: { tenantId: string; userId: string; kind: ReceiptKind; action: ReceiptAction; subject: string; counts?: Record<string, number>; now?: string }
): Promise<DataReceipt> {
  const ref = db.collection(COLLECTIONS.DATA_RECEIPTS).doc();
  const receipt: DataReceipt = {
    id: ref.id,
    code: receiptCode(ref.id),
    tenant_id: input.tenantId,
    user_id: input.userId,
    kind: input.kind,
    action: input.action,
    subject_hash: subjectHash(input.tenantId, input.subject),
    counts: input.counts ?? {},
    at: input.now ?? new Date().toISOString(),
  };
  await ref.set(receipt);
  return receipt;
}

/** The most recent receipts for one company, newest first. */
export async function listReceipts(db: Firestore, tenantId: string, limit = 50): Promise<DataReceipt[]> {
  const snapshot = await db.collection(COLLECTIONS.DATA_RECEIPTS).where("tenant_id", "==", tenantId).limit(500).get();
  return snapshot.docs
    .map((doc) => doc.data() as DataReceipt)
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, Math.min(Math.max(limit, 1), 200));
}
