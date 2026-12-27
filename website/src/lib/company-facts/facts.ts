/**
 * Company facts: the owner's current word about their business ("company name: UYI").
 *
 * One active value per key. A correction replaces the value and keeps the last few versions so it can be undone;
 * forgetting removes the fact and its history for good. This file is pure (no database), so every rule is tested
 * directly. The store applies it inside a transaction.
 */

import { canSee, canWrite, normalizeVisibility, type TenantRole, type Visibility } from "@/lib/tenancy/visibility";

export const MAX_FACTS = 200;
export const MAX_KEY_CHARS = 60;
export const MAX_VALUE_CHARS = 500;
/** Versions kept per fact so a change can be undone. Older ones are dropped, not archived. */
export const MAX_HISTORY = 5;
/** Deleted-fact receipts kept (key hash and time only, never the value). */
export const MAX_RECEIPTS = 50;

export type FactVersion = { value: string; at: string; by: string; source: string | null };

export type CompanyFact = {
  key: string;
  value: string;
  version: number;
  updated_at: string;
  updated_by: string;
  source: string | null;
  /** Changes to these (a name, a price, an owner) are stated back to the person in plain words. */
  sensitive: boolean;
  /** Who may read it: owner only, staff (the default), or public (fine to tell clients). */
  visibility: Visibility;
  history: FactVersion[];
};

export type DeletionReceipt = { key_hash: string; deleted_at: string; deleted_by: string };

export type CompanyFactsDocument = {
  facts: Record<string, CompanyFact>;
  receipts: DeletionReceipt[];
};

export class CompanyFactError extends Error {
  constructor(
    message: string,
    readonly code: "invalid_key" | "invalid_value" | "too_many" | "not_found" | "nothing_to_undo" | "secret" | "forbidden"
  ) {
    super(message);
    this.name = "CompanyFactError";
  }
}

export const emptyDocument = (): CompanyFactsDocument => ({ facts: {}, receipts: [] });

const FORBIDDEN = "Only the business owner can do that. Ask them to make this change.";

/** Records saved before roles existed say "all"; they become "staff". */
export function withNormalizedVisibility(document: CompanyFactsDocument): CompanyFactsDocument {
  const facts: Record<string, CompanyFact> = {};
  for (const [key, fact] of Object.entries(document.facts)) facts[key] = { ...fact, visibility: normalizeVisibility(fact.visibility) };
  return { ...document, facts };
}

/** The facts this role may read. */
export function visibleFacts(document: CompanyFactsDocument, role: TenantRole): CompanyFact[] {
  return Object.values(document.facts).filter((fact) => canSee(role, fact.visibility));
}

/** "Company Name", "company-name" and "company_name" are the same key. */
export function normalizeFactKey(input: unknown): string {
  const key = String(input ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!key) throw new CompanyFactError("A fact needs a short name, such as company_name.", "invalid_key");
  if (key.length > MAX_KEY_CHARS) throw new CompanyFactError(`A fact name is at most ${MAX_KEY_CHARS} characters.`, "invalid_key");
  return key;
}

export function normalizeFactValue(input: unknown): string {
  const value = String(input ?? "").replace(/\s+/g, " ").trim();
  if (!value) throw new CompanyFactError("A fact needs a value.", "invalid_value");
  if (value.length > MAX_VALUE_CHARS) throw new CompanyFactError(`A fact value is at most ${MAX_VALUE_CHARS} characters.`, "invalid_value");
  return value;
}

const SENSITIVE_KEY = /(^|_)(name|owner|founder|ceo|price|pricing|fee|rate|salary|bank|account|iban|tax|vat|address|domain|email|phone|legal|contract|currency)(_|$)/;

export const isSensitiveKey = (key: string) => SENSITIVE_KEY.test(key);

export type SetFactResult = {
  fact: CompanyFact;
  /** What it was before, when this replaced something. */
  previous: string | null;
  changed: boolean;
  created: boolean;
};

/** Sets a fact. The same value again changes nothing; a different one replaces it and keeps the old as history. */
export function applySetFact(
  document: CompanyFactsDocument,
  input: { key: string; value: string; by: string; source?: string | null; now: string; visibility?: Visibility; role?: TenantRole }
): { document: CompanyFactsDocument; result: SetFactResult } {
  const key = normalizeFactKey(input.key);
  const value = normalizeFactValue(input.value);
  const role = input.role ?? "owner";
  const existing = document.facts[key];
  // A fact you may not even see does not exist for you: it is neither revealed nor overwritten.
  if (existing && !canSee(role, existing.visibility)) throw new CompanyFactError(FORBIDDEN, "forbidden");
  const visibility = input.visibility ? normalizeVisibility(input.visibility) : existing ? normalizeVisibility(existing.visibility) : "staff";
  if (existing && visibility !== normalizeVisibility(existing.visibility) && role !== "owner") {
    throw new CompanyFactError(FORBIDDEN, "forbidden");
  }
  if (!canWrite(role, visibility, { sensitive: isSensitiveKey(key) }) || (existing && !canWrite(role, existing.visibility, { sensitive: existing.sensitive }))) {
    throw new CompanyFactError(FORBIDDEN, "forbidden");
  }
  if (!existing && Object.keys(document.facts).length >= MAX_FACTS) {
    throw new CompanyFactError(`Rearvy keeps at most ${MAX_FACTS} company facts. Forget one before adding another.`, "too_many");
  }
  if (existing && existing.value === value && normalizeVisibility(existing.visibility) === visibility) {
    return { document, result: { fact: existing, previous: existing.value, changed: false, created: false } };
  }
  const fact: CompanyFact = {
    key,
    value,
    version: (existing?.version ?? 0) + 1,
    updated_at: input.now,
    updated_by: input.by,
    source: input.source ?? null,
    sensitive: isSensitiveKey(key),
    visibility,
    history: existing
      ? [{ value: existing.value, at: existing.updated_at, by: existing.updated_by, source: existing.source }, ...existing.history].slice(0, MAX_HISTORY)
      : [],
  };
  return {
    document: { ...document, facts: { ...document.facts, [key]: fact } },
    result: { fact, previous: existing?.value ?? null, changed: true, created: !existing },
  };
}

/** Puts the previous version back. The version being undone is kept as history, so undo can itself be undone. */
export function applyUndoFact(
  document: CompanyFactsDocument,
  input: { key: string; by: string; now: string; role?: TenantRole }
): { document: CompanyFactsDocument; result: SetFactResult } {
  const key = normalizeFactKey(input.key);
  const role = input.role ?? "owner";
  const existing = document.facts[key];
  if (!existing || !canSee(role, existing.visibility)) throw new CompanyFactError(`There is no fact called ${key}.`, "not_found");
  if (!canWrite(role, existing.visibility, { sensitive: existing.sensitive })) throw new CompanyFactError(FORBIDDEN, "forbidden");
  const [last, ...rest] = existing.history;
  if (!last) throw new CompanyFactError(`There is nothing to undo for ${key}.`, "nothing_to_undo");
  const fact: CompanyFact = {
    ...existing,
    value: last.value,
    version: existing.version + 1,
    updated_at: input.now,
    updated_by: input.by,
    source: last.source,
    history: [{ value: existing.value, at: existing.updated_at, by: existing.updated_by, source: existing.source }, ...rest].slice(0, MAX_HISTORY),
  };
  return {
    document: { ...document, facts: { ...document.facts, [key]: fact } },
    result: { fact, previous: existing.value, changed: true, created: false },
  };
}

/** A cheap, non-reversible tag so the receipt can prove a delete happened without keeping what was deleted. */
export function keyHash(key: string): string {
  let hash = 5381;
  for (let index = 0; index < key.length; index += 1) hash = ((hash << 5) + hash + key.charCodeAt(index)) >>> 0;
  return hash.toString(16).padStart(8, "0");
}

/** Removes the fact and all of its history. Only a receipt (hashed key, time, who) is left. */
export function applyForgetFact(
  document: CompanyFactsDocument,
  input: { key: string; by: string; now: string; role?: TenantRole }
): { document: CompanyFactsDocument; result: { removed: boolean; key: string; removedValue: string | null } } {
  const key = normalizeFactKey(input.key);
  const role = input.role ?? "owner";
  const existing = document.facts[key];
  // Hidden facts look absent: forgetting one you cannot see neither reveals nor removes it.
  if (!existing || !canSee(role, existing.visibility)) return { document, result: { removed: false, key, removedValue: null } };
  if (!canWrite(role, existing.visibility, { sensitive: existing.sensitive })) throw new CompanyFactError(FORBIDDEN, "forbidden");
  const facts = { ...document.facts };
  delete facts[key];
  const receipts = [{ key_hash: keyHash(key), deleted_at: input.now, deleted_by: input.by }, ...document.receipts].slice(0, MAX_RECEIPTS);
  return { document: { facts, receipts }, result: { removed: true, key, removedValue: existing.value } };
}

/** The facts as a short block for a model: newest first, bounded so a long list cannot crowd out the conversation. */
export function renderFactsBlock(
  document: CompanyFactsDocument,
  limits: { maxFacts?: number; maxChars?: number; role?: TenantRole } = {}
): string {
  const maxFacts = limits.maxFacts ?? 40;
  const maxChars = limits.maxChars ?? 1_600;
  const facts = visibleFacts(document, limits.role ?? "owner")
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .slice(0, maxFacts);
  const lines: string[] = [];
  let used = 0;
  for (const fact of facts) {
    const line = `- ${fact.key}: ${fact.value}`;
    if (used + line.length + 1 > maxChars) break;
    lines.push(line);
    used += line.length + 1;
  }
  return lines.join("\n");
}
