import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { hasCredentialLikeText, redactSensitiveMemoryText } from "@/lib/sensitive-memory";
import type { TenantRole, Visibility } from "@/lib/tenancy/visibility";
import {
  CompanyFactError,
  applyForgetFact,
  applySetFact,
  applyUndoFact,
  emptyDocument,
  renderFactsBlock,
  withNormalizedVisibility,
  type CompanyFactsDocument,
  type SetFactResult,
} from "./facts";

/**
 * Facts live in ONE document per company so a chat turn reads them with a single database read, and an edit is
 * one transaction. For now the company is the person (tenant id = user id); a business account maps its members
 * to one tenant id when roles arrive, and nothing here changes.
 */
export const factsTenantFor = (userId: string) => userId;

type Stored = Partial<CompanyFactsDocument> & { tenant_id?: string; user_id?: string; updated_at?: string };

function read(data: Stored | undefined): CompanyFactsDocument {
  return withNormalizedVisibility({ facts: data?.facts ?? {}, receipts: data?.receipts ?? [] });
}

function reference(db: Firestore, tenantId: string) {
  return db.collection(COLLECTIONS.COMPANY_FACTS).doc(tenantId);
}

export async function loadCompanyFacts(db: Firestore, tenantId: string): Promise<CompanyFactsDocument> {
  const snapshot = await reference(db, tenantId).get();
  return snapshot.exists ? read(snapshot.data() as Stored) : emptyDocument();
}

/** The facts as a prompt block. Never throws: a database hiccup must not stop a chat. */
export async function loadCompanyFactsBlock(db: Firestore, tenantId: string, role: TenantRole = "owner"): Promise<string> {
  try {
    return renderFactsBlock(await loadCompanyFacts(db, tenantId), { role });
  } catch {
    return "";
  }
}

async function mutate<T>(
  db: Firestore,
  tenantId: string,
  change: (document: CompanyFactsDocument, now: string) => { document: CompanyFactsDocument; result: T }
): Promise<T> {
  const ref = reference(db, tenantId);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const now = new Date().toISOString();
    const { document, result } = change(snapshot.exists ? read(snapshot.data() as Stored) : emptyDocument(), now);
    transaction.set(ref, { tenant_id: tenantId, user_id: tenantId, updated_at: now, facts: document.facts, receipts: document.receipts });
    return result;
  });
}

export async function setCompanyFact(
  db: Firestore,
  tenantId: string,
  input: { key: string; value: string; by: string; source?: string | null; role?: TenantRole; visibility?: Visibility }
): Promise<SetFactResult> {
  // A password or a key is never a "company fact"; those belong in the encrypted vault.
  if (hasCredentialLikeText(input.value) || redactSensitiveMemoryText(input.value) !== input.value) {
    throw new CompanyFactError("That looks like a secret. Passwords and keys belong in the encrypted vault, not in company facts.", "secret");
  }
  return mutate(db, tenantId, (document, now) => applySetFact(document, { ...input, now }));
}

/** Several facts from one message, saved together: all of them or none. */
export async function setCompanyFacts(
  db: Firestore,
  tenantId: string,
  inputs: Array<{ key: string; value: string; visibility?: Visibility }>,
  context: { by: string; source?: string | null; role?: TenantRole }
): Promise<SetFactResult[]> {
  for (const input of inputs) {
    if (hasCredentialLikeText(input.value) || redactSensitiveMemoryText(input.value) !== input.value) {
      throw new CompanyFactError("One of those looks like a secret. Passwords and keys belong in the encrypted vault, not in company facts.", "secret");
    }
  }
  return mutate(db, tenantId, (document, now) => {
    let current = document;
    const results: SetFactResult[] = [];
    for (const input of inputs) {
      const applied = applySetFact(current, { ...input, by: context.by, source: context.source ?? null, role: context.role, now });
      current = applied.document;
      results.push(applied.result);
    }
    return { document: current, result: results };
  });
}

export async function undoCompanyFact(db: Firestore, tenantId: string, input: { key: string; by: string; role?: TenantRole }): Promise<SetFactResult> {
  return mutate(db, tenantId, (document, now) => applyUndoFact(document, { ...input, now }));
}

export async function forgetCompanyFact(db: Firestore, tenantId: string, input: { key: string; by: string; role?: TenantRole }) {
  return mutate(db, tenantId, (document, now) => applyForgetFact(document, { ...input, now }));
}
