import { createHash } from "node:crypto";
import type { DocumentData, DocumentReference, Firestore, QueryDocumentSnapshot } from "firebase-admin/firestore";
import { COLLECTIONS } from "@/lib/firebase/schema";

/**
 * A person may connect several accounts of one platform: two Gmail inboxes,
 * a personal and a business YouTube channel. Each account is its own
 * integration document. One of them is the platform's default, which tools
 * use unless the person names another account.
 *
 * Documents written before multiple accounts existed have no `is_default`.
 * The oldest account of a platform is then treated as its default, so every
 * existing connection keeps working unchanged.
 */

export type AccountDoc = QueryDocumentSnapshot<DocumentData>;

export interface AccountChoice {
  /** An exact integration document id, e.g. from the Accounts page. */
  integrationId?: string | null;
  /** Free text naming an account, e.g. "work@acme.com" or "Rearvy channel". */
  accountHint?: string | null;
  activeOnly?: boolean;
}

/** One field of an account document, read through `data()` so any snapshot works. */
function field(doc: { data(): DocumentData | undefined } | null | undefined, name: string): unknown {
  return doc?.data()?.[name];
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function createdAtMs(doc: AccountDoc): number {
  const value = field(doc, "created_at");
  if (typeof value === "string") return Date.parse(value) || 0;
  if (value instanceof Date) return value.getTime();
  // A Firestore Timestamp, as some connect flows store created_at.
  const maybe = value as { toMillis?: () => number } | null;
  if (maybe && typeof maybe.toMillis === "function") return maybe.toMillis();
  return 0;
}

/** Default first, then oldest first. Pure, so the ordering is tested directly. */
export function orderAccounts<T extends { isDefault: boolean; createdAtMs: number; id: string }>(accounts: T[]): T[] {
  return [...accounts].sort(
    (left, right) =>
      Number(right.isDefault) - Number(left.isDefault) ||
      left.createdAtMs - right.createdAtMs ||
      left.id.localeCompare(right.id)
  );
}

/** The account the person named for a platform in this reply, if any. */
export function preferredAccount(
  ctx: { accountPreferences?: Map<string, string> },
  provider: string
): string | null {
  return ctx.accountPreferences?.get(provider) ?? null;
}

/** Which account a request means. Pure: works on plain summaries. */
export function chooseAccount<T extends { id: string; name: string; accountId: string; isDefault: boolean; createdAtMs: number }>(
  accounts: T[],
  choice: Pick<AccountChoice, "integrationId" | "accountHint"> = {}
): T | null {
  if (accounts.length === 0) return null;
  if (choice.integrationId) {
    return accounts.find((account) => account.id === choice.integrationId) ?? null;
  }
  const hint = choice.accountHint?.trim().toLowerCase();
  if (hint) {
    const exact = accounts.find(
      (account) => account.name.toLowerCase() === hint || account.accountId.toLowerCase() === hint
    );
    if (exact) return exact;
    const partial = accounts.find((account) => account.name.toLowerCase().includes(hint));
    if (partial) return partial;
  }
  return orderAccounts(accounts)[0] ?? null;
}

function summary(doc: AccountDoc) {
  return {
    id: doc.id,
    name: text(field(doc, "provider_account_name")),
    accountId: text(field(doc, "provider_account_id")),
    isDefault: field(doc, "is_default") === true,
    createdAtMs: createdAtMs(doc),
    doc,
  };
}

/** Every account this person connected for a platform, default first. */
export async function listAccountDocs(
  db: Firestore,
  userId: string,
  provider: string,
  options: { activeOnly?: boolean } = {}
): Promise<AccountDoc[]> {
  let query = db.collection(COLLECTIONS.INTEGRATIONS).where("user_id", "==", userId).where("provider", "==", provider);
  if (options.activeOnly) query = query.where("status", "==", "active");
  const snapshot = await query.get();
  return orderAccounts(snapshot.docs.map(summary)).map((entry) => entry.doc);
}

/** The account a request means: the named one, or the platform's default. */
export async function resolveAccountDoc(
  db: Firestore,
  userId: string,
  provider: string,
  choice: AccountChoice = {}
): Promise<AccountDoc | null> {
  const docs = await listAccountDocs(db, userId, provider, { activeOnly: choice.activeOnly });
  return chooseAccount(docs.map(summary), choice)?.doc ?? null;
}

/** A short description of the other accounts, so the assistant can offer them. */
export function otherAccountsNote(docs: AccountDoc[], used: AccountDoc | null): string | null {
  const others = docs.filter((doc) => doc.id !== used?.id).map((doc) => text(field(doc, "provider_account_name")) || doc.id);
  if (others.length === 0) return null;
  return `Used ${text(field(used, "provider_account_name")) || "the default account"} (default). Also connected: ${others.join(", ")}. Ask which account if the request may mean another one.`;
}

function accountSuffix(providerAccountId: string): string {
  return createHash("sha256").update(providerAccountId).digest("hex").slice(0, 10);
}

/**
 * Where a newly authorised account is saved. Reconnecting the same account
 * updates its document; a different account of the same platform gets its
 * own. The first account of a platform keeps the platform's legacy document
 * id when one is given, so nothing that already points at it breaks.
 */
export async function accountRefForConnect(
  db: Firestore,
  userId: string,
  provider: string,
  providerAccountId: string,
  legacyId?: string
): Promise<{ ref: DocumentReference; isNew: boolean; isDefault: boolean }> {
  const docs = await listAccountDocs(db, userId, provider);
  const same = docs.find((doc) => text(field(doc, "provider_account_id")) === providerAccountId);
  if (same) {
    return { ref: same.ref, isNew: false, isDefault: field(same, "is_default") === true || docs[0]?.id === same.id };
  }
  const collection = db.collection(COLLECTIONS.INTEGRATIONS);
  // A legacy document without an account id is the same connection, not a new account.
  const unnamedLegacy = legacyId ? docs.find((doc) => doc.id === legacyId && !text(field(doc, "provider_account_id"))) : undefined;
  if (unnamedLegacy) return { ref: unnamedLegacy.ref, isNew: false, isDefault: true };
  if (docs.length === 0) {
    return { ref: legacyId ? collection.doc(legacyId) : collection.doc(), isNew: true, isDefault: true };
  }
  const id = `${legacyId ?? `${provider}_${userId}`}_${accountSuffix(providerAccountId)}`;
  return { ref: collection.doc(id), isNew: true, isDefault: false };
}

/** Makes one account the platform's default and clears it on the others. */
export async function setDefaultAccount(db: Firestore, userId: string, integrationId: string): Promise<boolean> {
  const ref = db.collection(COLLECTIONS.INTEGRATIONS).doc(integrationId);
  const target = await ref.get();
  if (!target.exists || field(target, "user_id") !== userId) return false;
  const docs = await listAccountDocs(db, userId, text(field(target, "provider")));
  const batch = db.batch();
  for (const doc of docs) batch.update(doc.ref, { is_default: doc.id === integrationId });
  await batch.commit();
  return true;
}

/**
 * After one account is removed, the oldest remaining account becomes the
 * default if the removed one was. Returns the remaining accounts.
 */
export async function promoteDefaultAfterRemoval(db: Firestore, userId: string, provider: string): Promise<AccountDoc[]> {
  const remaining = await listAccountDocs(db, userId, provider);
  if (remaining.length > 0 && !remaining.some((doc) => field(doc, "is_default") === true)) {
    await remaining[0].ref.update({ is_default: true });
  }
  return remaining;
}

/** The integration id a request names, from `?integration_id=` or a JSON body. */
export async function requestedIntegrationId(request: Request): Promise<string | null> {
  const fromQuery = new URL(request.url).searchParams.get("integration_id");
  if (fromQuery) return fromQuery;
  if (request.method === "GET" || request.method === "HEAD") return null;
  try {
    const body = (await request.clone().json()) as { integration_id?: unknown };
    return typeof body.integration_id === "string" && body.integration_id ? body.integration_id : null;
  } catch {
    return null;
  }
}
