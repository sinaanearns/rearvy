import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { decrypt, encrypt } from "@/lib/utils/encryption";
import {
  WebApiError,
  normalizeWebApiSiteName,
  parseWebApiSession,
  parseWebApiSite,
  specLeaksSession,
  type WebApiSite,
} from "./spec";

/**
 * One document per owner and site:
 * - `spec_json`: the operations API Anything learned (or healed) for the
 *   owner. Specs hold references to cookies, never their values, and a spec
 *   that repeats one of the site's session values is refused.
 * - `session`: the site's cookie jar and session values, AES-256-GCM
 *   encrypted, decrypted only to build a call's private home directory or to
 *   hand to the owner's own desktop app.
 * Bundled sites need no document until the owner signs in or a heal writes a
 * copy; a learned spec overrides the bundled one, as API Anything does.
 */

const MAX_SPEC_BYTES = 256 * 1024;
const MAX_SESSION_BYTES = 384 * 1024;
const MAX_SITES_PER_OWNER = 200;

export type WebApiSiteRecord = {
  user_id: string;
  site: string;
  spec_json: string | null;
  spec_updated_at: string | null;
  session: { encrypted: string; iv: string } | null;
  session_updated_at: string | null;
  logged_in: boolean;
  last_called_at: string | null;
  /**
   * Set when the owner removed the site: the spec and session are gone here,
   * and the desktop app deletes its own copy before its next job for the site.
   */
  forgotten_at?: string | null;
  created_at: string;
  updated_at: string;
};

export function webApiSiteDocId(userId: string, site: string) {
  return `wapi_${createHash("sha256").update(userId).update("\0").update(site).digest("hex")}`;
}

function siteRef(db: Firestore, userId: string, site: string) {
  return db.collection(COLLECTIONS.WEB_API_SITES).doc(webApiSiteDocId(userId, site));
}

function ownedRecord(data: unknown, userId: string): WebApiSiteRecord | null {
  if (!data || typeof data !== "object") return null;
  const record = data as WebApiSiteRecord;
  return record.user_id === userId ? record : null;
}

export async function getWebApiSiteRecord(db: Firestore, userId: string, site: string) {
  const snapshot = await siteRef(db, userId, normalizeWebApiSiteName(site)).get();
  return snapshot.exists ? ownedRecord(snapshot.data(), userId) : null;
}

export async function listWebApiSiteRecords(db: Firestore, userId: string) {
  const snapshot = await db
    .collection(COLLECTIONS.WEB_API_SITES)
    .where("user_id", "==", userId)
    .limit(MAX_SITES_PER_OWNER)
    .get();
  return snapshot.docs
    .map((doc) => ownedRecord(doc.data(), userId))
    .filter((record): record is WebApiSiteRecord => record !== null);
}

/** The owner's learned spec for a site, or null (then the bundled one applies). */
export function learnedSpecOf(record: WebApiSiteRecord | null): WebApiSite | null {
  if (!record?.spec_json) return null;
  try {
    return parseWebApiSite(JSON.parse(record.spec_json));
  } catch {
    return null;
  }
}

/** The decrypted session file text, or null. */
export function sessionTextOf(record: WebApiSiteRecord | null): string | null {
  if (!record?.session) return null;
  return decrypt(record.session.encrypted, record.session.iv);
}

function baseRecord(userId: string, site: string, now: string): WebApiSiteRecord {
  return {
    user_id: userId,
    site,
    spec_json: null,
    spec_updated_at: null,
    session: null,
    session_updated_at: null,
    logged_in: false,
    last_called_at: null,
    created_at: now,
    updated_at: now,
  };
}

export type WebApiSyncInput = {
  site: string;
  /** A learned or healed spec, as API Anything wrote it. */
  spec?: unknown;
  /** The session file's text, as API Anything wrote it. */
  sessionText?: string | null;
};

/**
 * Saves what a call, heal, teach or sign-in produced. The spec is checked
 * against the session that goes with it, so a template can never carry a
 * cookie value into a field that is not encrypted.
 */
export async function syncWebApiSite(db: Firestore, userId: string, input: WebApiSyncInput, now = new Date().toISOString()) {
  const site = normalizeWebApiSiteName(input.site);
  const ref = siteRef(db, userId, site);

  let specJson: string | null = null;
  if (input.spec !== undefined && input.spec !== null) {
    const spec = parseWebApiSite(input.spec);
    if (spec.name !== site) throw new WebApiError(`The spec is for ${spec.name}, not ${site}.`);
    specJson = JSON.stringify(spec);
    if (Buffer.byteLength(specJson) > MAX_SPEC_BYTES) throw new WebApiError("The learned spec is too large to save.");
  }

  let sessionText: string | null = null;
  if (typeof input.sessionText === "string" && input.sessionText.trim()) {
    if (Buffer.byteLength(input.sessionText) > MAX_SESSION_BYTES) throw new WebApiError("The site's session is too large to save.");
    if (!parseWebApiSession(input.sessionText)) throw new WebApiError("The site's session file is not valid.");
    sessionText = input.sessionText;
  }

  if (specJson === null && sessionText === null) return null;

  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const existing = snapshot.exists ? ownedRecord(snapshot.data(), userId) : null;
    if (snapshot.exists && !existing) throw new WebApiError("That site record belongs to someone else.", 403);
    const record = existing ?? baseRecord(userId, site, now);

    const session = parseWebApiSession(sessionText ?? sessionTextOf(record));
    const nextSpecJson = specJson ?? record.spec_json;
    if (nextSpecJson && specLeaksSession(nextSpecJson, session)) {
      throw new WebApiError("The learned spec contains a live session value, so it was not saved.");
    }

    const next: WebApiSiteRecord = { ...record, forgotten_at: null, updated_at: now };
    if (specJson !== null && specJson !== record.spec_json) {
      next.spec_json = specJson;
      next.spec_updated_at = now;
    }
    if (sessionText !== null) {
      next.session = encrypt(sessionText);
      next.session_updated_at = now;
      next.logged_in = (session?.cookies.length ?? 0) > 0;
    }
    tx.set(ref, next);
    return next;
  });
}

/**
 * Removes what Rearvy holds for a site (the learned spec and the sign-in),
 * leaving a marker so the owner's desktop app deletes its copy too.
 */
export async function deleteWebApiSite(db: Firestore, userId: string, site: string, now = new Date().toISOString()) {
  const ref = siteRef(db, userId, normalizeWebApiSiteName(site));
  const snapshot = await ref.get();
  const record = snapshot.exists ? ownedRecord(snapshot.data(), userId) : null;
  if (!record) return false;
  const forgotten: WebApiSiteRecord = {
    ...record,
    spec_json: null,
    spec_updated_at: null,
    session: null,
    session_updated_at: null,
    logged_in: false,
    forgotten_at: now,
    updated_at: now,
  };
  await ref.set(forgotten);
  return true;
}

/**
 * Keeps calls to one site at human pace (the gap API Anything keeps locally),
 * across every server instance. Returns how long the caller must wait first.
 */
export async function reserveWebApiCallSlot(
  db: Firestore,
  userId: string,
  site: string,
  minIntervalMs = 1_000,
  nowMs = Date.now()
): Promise<number> {
  const normalized = normalizeWebApiSiteName(site);
  const ref = siteRef(db, userId, normalized);
  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const existing = snapshot.exists ? ownedRecord(snapshot.data(), userId) : null;
    if (snapshot.exists && !existing) throw new WebApiError("That site record belongs to someone else.", 403);
    const lastMs = existing?.last_called_at ? Date.parse(existing.last_called_at) : Number.NaN;
    const slotMs = Number.isFinite(lastMs) ? Math.max(nowMs, lastMs + minIntervalMs) : nowMs;
    const slot = new Date(slotMs).toISOString();
    if (existing) {
      tx.set(ref, { last_called_at: slot }, { merge: true });
    } else {
      tx.set(ref, { ...baseRecord(userId, normalized, new Date(nowMs).toISOString()), last_called_at: slot });
    }
    return slotMs - nowMs;
  });
}
