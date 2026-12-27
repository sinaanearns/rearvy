import type { Firestore } from "firebase-admin/firestore";

import { writeReceipt } from "@/lib/data-lifecycle/receipts";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { hasCredentialLikeText, redactSensitiveMemoryText } from "@/lib/sensitive-memory";
import type { TenantContext } from "@/lib/tenancy/context";
import { canWrite, normalizeVisibility, type Visibility } from "@/lib/tenancy/visibility";
import { LearningError, getLearningConsent } from "./consent";

/**
 * Approved examples: a question and the answer a person says is right, kept for learning. They are not scraped
 * from chats; a person approves each one. Each remembers the documents and facts it was written from
 * (`source_refs`), so that deleting or changing a source marks the example tainted and it is never used again.
 */

export type ExampleKind = "accepted_answer" | "edited_draft" | "owner_written";

export type LearningExample = {
  id: string;
  tenant_id: string;
  /** Who approved it. */
  user_id: string;
  kind: ExampleKind;
  prompt: string;
  response: string;
  visibility: Visibility;
  /** What it was written from: "doc:<documentId>" or "fact:<key>". */
  source_refs: string[];
  tainted: boolean;
  tainted_reason: string | null;
  created_at: string;
};

export const MAX_PROMPT = 4_000;
export const MAX_RESPONSE = 6_000;
export const MAX_EXAMPLES_PER_COMPANY = 5_000;
const KINDS: readonly ExampleKind[] = ["accepted_answer", "edited_draft", "owner_written"];
const REF_PATTERN = /^(doc|fact):[A-Za-z0-9._:-]{1,200}$/;

const collection = (db: Firestore) => db.collection(COLLECTIONS.LEARNING_EXAMPLES);

export async function addLearningExample(
  db: Firestore,
  tenant: TenantContext,
  input: { kind: ExampleKind; prompt: string; response: string; visibility?: Visibility; sourceRefs?: string[] }
): Promise<LearningExample> {
  if (tenant.role === "public") throw new LearningError("Only people in the company can approve examples.", "forbidden", 403);
  if (!(await getLearningConsent(db, tenant.tenantId)).enabled) {
    throw new LearningError("Learning is switched off for this company. The owner can switch it on.", "consent_off", 409);
  }
  if (!KINDS.includes(input.kind)) throw new LearningError("Unknown example kind.", "invalid", 422);
  const prompt = String(input.prompt ?? "").trim();
  const response = String(input.response ?? "").trim();
  if (!prompt || !response) throw new LearningError("An example needs both the question and the answer.", "invalid", 422);
  if (prompt.length > MAX_PROMPT || response.length > MAX_RESPONSE) throw new LearningError("That example is too long.", "invalid", 422);
  for (const text of [prompt, response]) {
    if (hasCredentialLikeText(text) || redactSensitiveMemoryText(text) !== text) {
      throw new LearningError("That looks like it contains a secret or private detail (a key, password or similar). Remove it first.", "secret", 422);
    }
  }
  const visibility = normalizeVisibility(input.visibility ?? "staff");
  if (!canWrite(tenant.role, visibility)) throw new LearningError("Only the owner can approve examples at that visibility.", "forbidden", 403);
  const refs = [...new Set((input.sourceRefs ?? []).map(String))];
  if (refs.some((ref) => !REF_PATTERN.test(ref)) || refs.length > 20) throw new LearningError("Sources look like doc:<id> or fact:<key>.", "invalid", 422);

  const existing = await collection(db).where("tenant_id", "==", tenant.tenantId).limit(MAX_EXAMPLES_PER_COMPANY + 1).get();
  if (existing.size >= MAX_EXAMPLES_PER_COMPANY) throw new LearningError("This company has reached its limit of approved examples.", "too_many", 409);

  const ref = collection(db).doc();
  const example: LearningExample = {
    id: ref.id,
    tenant_id: tenant.tenantId,
    user_id: tenant.userId,
    kind: input.kind,
    prompt,
    response,
    visibility,
    source_refs: refs,
    tainted: false,
    tainted_reason: null,
    created_at: new Date().toISOString(),
  };
  await ref.set(example);
  return example;
}

/** The owner sees every example of the company; an employee sees only their own. */
export async function listLearningExamples(db: Firestore, tenant: TenantContext): Promise<LearningExample[]> {
  if (tenant.role === "public") return [];
  const snapshot = await collection(db).where("tenant_id", "==", tenant.tenantId).limit(MAX_EXAMPLES_PER_COMPANY).get();
  return snapshot.docs
    .map((doc) => doc.data() as LearningExample)
    .filter((example) => tenant.role === "owner" || example.user_id === tenant.userId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function deleteLearningExample(db: Firestore, tenant: TenantContext, id: string) {
  const ref = collection(db).doc(id);
  const snapshot = await ref.get();
  const example = snapshot.data() as LearningExample | undefined;
  // One that is not yours looks like one that does not exist.
  if (!snapshot.exists || !example || example.tenant_id !== tenant.tenantId || (tenant.role !== "owner" && example.user_id !== tenant.userId)) {
    throw new LearningError("Example not found.", "not_found", 404);
  }
  await ref.delete();
  return writeReceipt(db, { tenantId: tenant.tenantId, userId: tenant.userId, kind: "learning_example", action: "deleted", subject: id, counts: { examples: 1 } });
}

/**
 * A source was deleted or changed: every example written from it is tainted and will never be exported or trained
 * on again. Returns how many were marked.
 */
export async function taintExamplesFrom(db: Firestore, tenantId: string, refs: string[], reason: string): Promise<number> {
  const wanted = new Set(refs);
  if (wanted.size === 0) return 0;
  const snapshot = await collection(db).where("tenant_id", "==", tenantId).limit(MAX_EXAMPLES_PER_COMPANY).get();
  let marked = 0;
  for (const doc of snapshot.docs) {
    const example = doc.data() as LearningExample;
    if (example.tainted || !example.source_refs?.some((ref) => wanted.has(ref))) continue;
    await doc.ref.set({ tainted: true, tainted_reason: reason, tainted_at: new Date().toISOString() }, { merge: true });
    marked += 1;
  }
  return marked;
}
