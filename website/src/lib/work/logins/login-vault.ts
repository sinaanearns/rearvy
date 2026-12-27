import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { decrypt, encrypt } from "@/lib/utils/encryption";
import { parseTotpInput, TotpError, type TotpConfig } from "./login-totp";

/**
 * The owner's logins that their workers may use.
 *
 * A worker needs to sign in to the places it works, and it has to remember how
 * after the owner has told it once. The rule that makes that safe is that a
 * model never holds a secret:
 *
 * - the password is encrypted at rest (AES-256-GCM, the integration key) and a
 *   handle with the site and username is all any prompt, plan, receipt or log
 *   ever carries;
 * - the secret is read only at the moment the browser types it into a page,
 *   and only into a page on that login's own site (see `login-placeholders.ts`);
 * - one login per site per owner, owner-scoped on every read, and the owner can
 *   see and delete each one;
 * - an authenticator secret, when the owner chooses to save one, is sealed with
 *   the password and treated exactly the same way (see `login-totp.ts`).
 */

export type LoginSource = "owner" | "found" | "created";

export type LoginHandle = {
  id: string;
  site: string;
  username: string;
  source: LoginSource;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
  /** Whether an authenticator secret is saved. The secret itself never leaves the vault. */
  has_totp: boolean;
};

export type LoginSecret = { site: string; username: string; password: string; totp?: TotpConfig };

export class LoginVaultError extends Error {
  constructor(message: string, readonly status = 422) {
    super(message);
    this.name = "LoginVaultError";
  }
}

const MAX_USERNAME = 320;
const MAX_PASSWORD = 1_024;
const MAX_LOGINS_PER_OWNER = 200;
const DOMAIN = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** "https://www.LinkedIn.com/in/me" and "linkedin.com" both become "linkedin.com". */
export function normalizeSite(input: unknown): string {
  if (typeof input !== "string") throw new LoginVaultError("A website is required.");
  let value = input.trim().toLowerCase();
  if (!value) throw new LoginVaultError("A website is required.");
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(value)) value = `https://${value}`;
  let host: string;
  try {
    host = new URL(value).hostname;
  } catch {
    throw new LoginVaultError("That website address is not valid.");
  }
  host = host.replace(/^www\./, "").replace(/\.$/, "");
  if (!DOMAIN.test(host)) throw new LoginVaultError("That website address is not valid.");
  return host;
}

/** Whether a page on `host` belongs to the login's `site` (itself or a subdomain). */
export function hostBelongsToSite(host: string, site: string) {
  const cleanHost = host.trim().toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  return cleanHost === site || cleanHost.endsWith(`.${site}`);
}

function loginId(userId: string, site: string) {
  return `login_${createHash("sha256").update(userId).update("\0").update(site).digest("hex")}`;
}

function iso(value?: string) {
  const date = value ? new Date(value) : new Date();
  if (!Number.isFinite(date.getTime())) throw new RangeError("Login timestamp is invalid.");
  return date.toISOString();
}

function toHandle(id: string, userId: string, data: Record<string, unknown> | undefined): LoginHandle | null {
  if (
    !data ||
    data.user_id !== userId ||
    typeof data.site !== "string" ||
    typeof data.username !== "string" ||
    typeof data.created_at !== "string"
  ) {
    return null;
  }
  const source: LoginSource =
    data.source === "found" || data.source === "created" ? data.source : "owner";
  return {
    id,
    site: data.site,
    username: data.username,
    source,
    created_at: data.created_at,
    updated_at: typeof data.updated_at === "string" ? data.updated_at : data.created_at,
    last_used_at: typeof data.last_used_at === "string" ? data.last_used_at : null,
    has_totp: data.has_totp === true,
  };
}

/** Stores or replaces the login for a site. The password never comes back out as text. */
export async function saveLogin(
  db: Firestore,
  userId: string,
  input: {
    site: unknown;
    username: unknown;
    password: unknown;
    /** Authenticator secret or otpauth:// link. Omit to keep the saved one; pass null to remove it. */
    totpSecret?: unknown;
    source?: LoginSource;
    now?: string;
  }
): Promise<LoginHandle> {
  const site = normalizeSite(input.site);
  const username = typeof input.username === "string" ? input.username.trim() : "";
  const password = typeof input.password === "string" ? input.password : "";
  if (!username || username.length > MAX_USERNAME || /[\u0000-\u001f]/.test(username)) {
    throw new LoginVaultError("A username or email is required.");
  }
  if (!password || password.length > MAX_PASSWORD) {
    throw new LoginVaultError("A password is required.");
  }
  const now = iso(input.now);
  const id = loginId(userId, site);
  const reference = db.collection(COLLECTIONS.WORK_LOGINS).doc(id);
  const existing = await reference.get();
  if (!existing.exists) {
    const count = (
      await db.collection(COLLECTIONS.WORK_LOGINS).where("user_id", "==", userId).limit(MAX_LOGINS_PER_OWNER + 1).get()
    ).size;
    if (count >= MAX_LOGINS_PER_OWNER) {
      throw new LoginVaultError("You have reached the limit of saved logins. Delete one first.", 409);
    }
  }
  const previous = existing.data();
  let totp: TotpConfig | null = null;
  if (input.totpSecret === undefined) {
    // Changing the password must not silently drop the second factor, but a different
    // account on the same site (a new username) never inherits the old one's secret.
    totp =
      previous?.has_totp === true && previous.username === username
        ? (await readLoginSecret(db, userId, site))?.totp ?? null
        : null;
  } else if (input.totpSecret !== null && input.totpSecret !== "") {
    try {
      totp = parseTotpInput(input.totpSecret);
    } catch (error) {
      if (error instanceof TotpError) throw new LoginVaultError(error.message);
      throw error;
    }
  }
  const sealed = encrypt(JSON.stringify(totp ? { password, totp } : { password }));
  const document = {
    user_id: userId,
    site,
    username,
    source: input.source ?? "owner",
    secret_encrypted: sealed.encrypted,
    secret_iv: sealed.iv,
    created_at: typeof previous?.created_at === "string" ? previous.created_at : now,
    updated_at: now,
    last_used_at: null,
    has_totp: totp !== null,
  };
  await reference.set(document);
  return toHandle(id, userId, document) as LoginHandle;
}

/** Every saved login, without a secret. */
export async function listLoginHandles(db: Firestore, userId: string): Promise<LoginHandle[]> {
  const snapshot = await db
    .collection(COLLECTIONS.WORK_LOGINS)
    .where("user_id", "==", userId)
    .limit(MAX_LOGINS_PER_OWNER)
    .get();
  return snapshot.docs
    .flatMap((entry) => {
      const handle = toHandle(entry.id, userId, entry.data());
      return handle ? [handle] : [];
    })
    .sort((left, right) => left.site.localeCompare(right.site));
}

export async function findLoginHandle(db: Firestore, userId: string, siteInput: unknown) {
  const site = normalizeSite(siteInput);
  const snapshot = await db.collection(COLLECTIONS.WORK_LOGINS).doc(loginId(userId, site)).get();
  return toHandle(snapshot.id, userId, snapshot.data());
}

/**
 * The secret itself. Only the browser-typing step calls this; nothing that is
 * shown to a model, saved to a receipt or sent to a client may.
 */
export async function readLoginSecret(db: Firestore, userId: string, siteInput: unknown): Promise<LoginSecret | null> {
  const site = normalizeSite(siteInput);
  const snapshot = await db.collection(COLLECTIONS.WORK_LOGINS).doc(loginId(userId, site)).get();
  const data = snapshot.data();
  const handle = toHandle(snapshot.id, userId, data);
  if (!handle || !data || typeof data.secret_encrypted !== "string" || typeof data.secret_iv !== "string") {
    return null;
  }
  try {
    const parsed = JSON.parse(decrypt(data.secret_encrypted, data.secret_iv)) as { password?: unknown; totp?: unknown };
    if (typeof parsed.password !== "string" || !parsed.password) return null;
    const secret: LoginSecret = { site: handle.site, username: handle.username, password: parsed.password };
    if (parsed.totp && typeof parsed.totp === "object") {
      const stored = parsed.totp as Partial<TotpConfig>;
      try {
        // Re-validate on the way out so a damaged record is dropped, never half-used.
        secret.totp = parseTotpInput(
          `otpauth://totp/x?secret=${stored.secret ?? ""}&digits=${stored.digits ?? 6}&period=${stored.period ?? 30}&algorithm=${stored.algorithm ?? "SHA1"}`
        );
      } catch {
        // A password-only sign-in still works.
      }
    }
    return secret;
  } catch {
    return null;
  }
}

export async function markLoginUsed(db: Firestore, userId: string, siteInput: unknown, now?: string) {
  const site = normalizeSite(siteInput);
  const reference = db.collection(COLLECTIONS.WORK_LOGINS).doc(loginId(userId, site));
  const snapshot = await reference.get();
  if (!toHandle(snapshot.id, userId, snapshot.data())) return;
  await reference.set({ last_used_at: iso(now) }, { merge: true });
}

export async function deleteLogin(db: Firestore, userId: string, id: string) {
  const reference = db.collection(COLLECTIONS.WORK_LOGINS).doc(id);
  const snapshot = await reference.get();
  if (!toHandle(snapshot.id, userId, snapshot.data())) {
    throw new LoginVaultError("Login not found.", 404);
  }
  await reference.delete();
}
