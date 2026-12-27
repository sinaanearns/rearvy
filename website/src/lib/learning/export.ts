import type { Firestore } from "firebase-admin/firestore";

import { subjectHash } from "@/lib/data-lifecycle/receipts";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { rearvyIndex } from "@/lib/rearvy-knowledge";
import { canSee, type Visibility } from "@/lib/tenancy/visibility";
import { LearningError, getLearningConsent } from "./consent";
import type { LearningExample } from "./examples";

/**
 * Training data, built only from what may still be used: the company has switched learning on, the example was
 * approved, none of its sources was deleted or changed, and it is at a visibility the adapter's audience may
 * see. Nothing else is ever written out. One company per dataset; companies are never mixed.
 */

export const EXPORT_FORMAT = 1;
export const MAX_ROWS = 5_000;

/** The adapter's audience decides which approved examples may teach it: staff adapters never see owner-only ones. */
export type Audience = Visibility;

export type ChatRow = { messages: Array<{ role: "system" | "user" | "assistant"; content: string }> };

export type Manifest = {
  format: number;
  kind: "company" | "rearvy";
  /** Salted hash of the company id; never the id itself. */
  tenant_hash: string | null;
  audience: Audience | null;
  created_at: string;
  rows: number;
  /** Salted hashes of the examples used. The training registry compares these with what still exists. */
  example_hashes: string[];
  consent_updated_at: string | null;
};

/** Style, not facts: no company name, no figures. Facts stay in memory so that deleting them really deletes them. */
export const TRAINING_SYSTEM_PROMPT =
  "You are Rearvy, an assistant that works for a company. Answer helpfully and plainly. Use only the company's information you are given in the conversation; if it is not there, say so instead of guessing.";

const toRow = (prompt: string, response: string): ChatRow => ({
  messages: [
    { role: "system", content: TRAINING_SYSTEM_PROMPT },
    { role: "user", content: prompt },
    { role: "assistant", content: response },
  ],
});

/** Which audiences may learn from an example of this visibility. */
export const usableForAudience = (audience: Audience, visibility: Visibility): boolean => canSee(audienceRole(audience), visibility);
const audienceRole = (audience: Audience) => (audience === "owner" ? "owner" : audience === "staff" ? "employee" : "public");

export async function exportCompanyDataset(
  db: Firestore,
  tenantId: string,
  options: { audience?: Audience; now?: string } = {}
): Promise<{ rows: ChatRow[]; manifest: Manifest }> {
  const audience = options.audience ?? "staff";
  const consent = await getLearningConsent(db, tenantId);
  if (!consent.enabled) throw new LearningError("Learning is switched off for this company, so nothing can be exported.", "consent_off", 409);

  const snapshot = await db.collection(COLLECTIONS.LEARNING_EXAMPLES).where("tenant_id", "==", tenantId).limit(MAX_ROWS * 2).get();
  const seen = new Set<string>();
  const used: LearningExample[] = [];
  for (const doc of snapshot.docs) {
    const example = doc.data() as LearningExample;
    if (example.tainted || !usableForAudience(audience, example.visibility)) continue;
    const key = `${example.prompt}\u0000${example.response}`;
    if (seen.has(key)) continue;
    seen.add(key);
    used.push(example);
  }
  used.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  const chosen = used.slice(0, MAX_ROWS);
  return {
    rows: chosen.map((example) => toRow(example.prompt, example.response)),
    manifest: {
      format: EXPORT_FORMAT,
      kind: "company",
      tenant_hash: subjectHash(tenantId, "tenant"),
      audience,
      created_at: options.now ?? new Date().toISOString(),
      rows: chosen.length,
      example_hashes: chosen.map((example) => subjectHash(tenantId, example.id)),
      consent_updated_at: consent.updated_at,
    },
  };
}

/** Rearvy's own set: built from the public product documentation, so it holds no company data by construction. */
export function buildRearvyDataset(now = new Date().toISOString()): { rows: ChatRow[]; manifest: Manifest } {
  const rows: ChatRow[] = [];
  for (const chunk of rearvyIndex()) {
    if (chunk.id.startsWith("rearvy://faq/")) rows.push(toRow(chunk.title, chunk.text));
    else if (chunk.id.startsWith("rearvy://feature/")) rows.push(toRow(`How does ${chunk.title} work in Rearvy?`, chunk.text));
    else if (chunk.id.startsWith("rearvy://about/") || chunk.id === "rearvy://guide/getting-started") rows.push(toRow(`Tell me about: ${chunk.title}`, chunk.text));
  }
  return { rows, manifest: { format: EXPORT_FORMAT, kind: "rearvy", tenant_hash: null, audience: null, created_at: now, rows: rows.length, example_hashes: [], consent_updated_at: null } };
}

export type LearningStatus = {
  consent_enabled: boolean;
  /** Hashes in the manifest whose example is gone, tainted, no longer allowed for the audience, or whose consent was withdrawn. */
  revoked_hashes: string[];
  checked_at: string;
};

/**
 * Has anything an exported dataset was built from been withdrawn? The training registry reads this and switches
 * off any adapter trained on a revoked example.
 */
export async function learningStatus(db: Firestore, tenantId: string, manifest: Manifest, now = new Date().toISOString()): Promise<LearningStatus> {
  if (manifest.kind !== "company" || !manifest.audience) throw new LearningError("Only a company manifest can be checked.", "invalid", 422);
  const consent = await getLearningConsent(db, tenantId);
  if (!consent.enabled) return { consent_enabled: false, revoked_hashes: [...manifest.example_hashes], checked_at: now };
  const snapshot = await db.collection(COLLECTIONS.LEARNING_EXAMPLES).where("tenant_id", "==", tenantId).limit(MAX_ROWS * 2).get();
  const valid = new Set<string>();
  for (const doc of snapshot.docs) {
    const example = doc.data() as LearningExample;
    if (!example.tainted && usableForAudience(manifest.audience, example.visibility)) valid.add(subjectHash(tenantId, example.id));
  }
  return { consent_enabled: true, revoked_hashes: manifest.example_hashes.filter((hash) => !valid.has(hash)), checked_at: now };
}

/** JSON Lines, one chat per line. */
export const toJsonl = (rows: readonly ChatRow[]) => rows.map((row) => JSON.stringify(row)).join("\n") + (rows.length ? "\n" : "");
