import admin, { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import {
  REARVY_API_KEY_NAME,
  REARVY_API_KEY_PLAN,
  REARVY_API_KEY_SCOPES,
  REARVY_API_KEY_TYPE,
  generateRearvyApiKey,
  hashRearvyApiKey,
  isRearvyApiKeyFormat,
  rearvyApiKeyHashesMatch,
  resolveApiKeyLabel,
  type ApiKeyLabelDecision,
} from "./rearvy-api-key";

const log = createServerLogger("RearvyApiKeyStore");

/** Enough for scripts, CI, and a few machines; not enough to farm keys. */
export const MAX_ACTIVE_KEYS_PER_USER = 10;

export type RearvyApiKeyStatus = "active" | "revoked";

export type StoredRearvyApiKey = {
  id: string;
  user_id: string;
  key_type: typeof REARVY_API_KEY_TYPE;
  label: string;
  key_hash: string;
  key_preview: string;
  status: RearvyApiKeyStatus;
  plan: typeof REARVY_API_KEY_PLAN;
  scopes: string[];
  request_count: number;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};

/** The shape safe to hand back to a client — never includes `key_hash`. */
export type PublicRearvyApiKey = Omit<StoredRearvyApiKey, "key_hash">;

function toPublicKey(doc: StoredRearvyApiKey): PublicRearvyApiKey {
  const { key_hash: _keyHash, ...rest } = doc;
  return rest;
}

function readKeyDoc(
  doc: FirebaseFirestore.QueryDocumentSnapshot | FirebaseFirestore.DocumentSnapshot
): StoredRearvyApiKey | null {
  const data = doc.data();
  if (!data) {
    return null;
  }

  return {
    id: doc.id,
    user_id: typeof data.user_id === "string" ? data.user_id : "",
    key_type: REARVY_API_KEY_TYPE,
    label: typeof data.label === "string" && data.label ? data.label : REARVY_API_KEY_NAME,
    key_hash: typeof data.key_hash === "string" ? data.key_hash : "",
    key_preview: typeof data.key_preview === "string" ? data.key_preview : "",
    status: data.status === "revoked" ? "revoked" : "active",
    plan: REARVY_API_KEY_PLAN,
    // The free plan grants the complete current capability set. Merge newly
    // added additive scopes so existing active keys do not require rotation.
    scopes: Array.from(
      new Set([
        ...(Array.isArray(data.scopes)
          ? data.scopes.filter(
              (scope): scope is string =>
                typeof scope === "string" &&
                REARVY_API_KEY_SCOPES.includes(
                  scope as (typeof REARVY_API_KEY_SCOPES)[number]
                )
            )
          : []),
        ...REARVY_API_KEY_SCOPES,
      ])
    ),
    request_count: typeof data.request_count === "number" ? data.request_count : 0,
    created_at: typeof data.created_at === "string" ? data.created_at : new Date(0).toISOString(),
    updated_at: typeof data.updated_at === "string" ? data.updated_at : new Date(0).toISOString(),
    last_used_at: typeof data.last_used_at === "string" ? data.last_used_at : null,
    revoked_at: typeof data.revoked_at === "string" ? data.revoked_at : null,
  };
}

function keysCollection() {
  return adminDb.collection(COLLECTIONS.REARVY_API_KEYS);
}

export async function listApiKeys(userId: string): Promise<PublicRearvyApiKey[]> {
  const snapshot = await keysCollection().where("user_id", "==", userId).get();

  return snapshot.docs
    .map(readKeyDoc)
    .filter((doc): doc is StoredRearvyApiKey => doc !== null)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map(toPublicKey);
}

export type CreateApiKeyResult =
  | {
      ok: true;
      /** Plaintext secret — shown once, then unrecoverable. */
      key: string;
      apiKey: PublicRearvyApiKey;
      labelDecision: ApiKeyLabelDecision;
    }
  | { ok: false; error: string };

export async function createApiKey(
  userId: string,
  requestedLabel: unknown
): Promise<CreateApiKeyResult> {
  const existing = await listApiKeys(userId);
  const activeCount = existing.filter((key) => key.status === "active").length;

  if (activeCount >= MAX_ACTIVE_KEYS_PER_USER) {
    return {
      ok: false,
      error: `You already have ${MAX_ACTIVE_KEYS_PER_USER} active keys. Revoke one before creating another.`,
    };
  }

  const labelDecision = resolveApiKeyLabel(requestedLabel);
  const generated = generateRearvyApiKey();
  const now = new Date().toISOString();

  const record: Omit<StoredRearvyApiKey, "id"> = {
    user_id: userId,
    key_type: REARVY_API_KEY_TYPE,
    label: labelDecision.label,
    key_hash: generated.keyHash,
    key_preview: generated.keyPreview,
    status: "active",
    plan: REARVY_API_KEY_PLAN,
    scopes: [...REARVY_API_KEY_SCOPES],
    request_count: 0,
    created_at: now,
    updated_at: now,
    last_used_at: null,
    revoked_at: null,
  };

  const docRef = await keysCollection().add(record);
  log.info(`Issued ${REARVY_API_KEY_NAME} ${docRef.id} for user ${userId}`);

  return {
    ok: true,
    key: generated.key,
    apiKey: toPublicKey({ ...record, id: docRef.id }),
    labelDecision,
  };
}

export type RenameApiKeyResult =
  | { ok: true; apiKey: PublicRearvyApiKey; labelDecision: ApiKeyLabelDecision }
  | { ok: false; error: string };

/**
 * Renames a key's nickname only. The requested label still goes through
 * `resolveApiKeyLabel`, so an attempt to relabel the key as another provider's
 * credential is refused and the canonical name is written back instead.
 */
export async function renameApiKey(
  userId: string,
  keyId: string,
  requestedLabel: unknown
): Promise<RenameApiKeyResult> {
  const docRef = keysCollection().doc(keyId);
  const snapshot = await docRef.get();
  const existing = snapshot.exists ? readKeyDoc(snapshot) : null;

  if (!existing || existing.user_id !== userId) {
    return { ok: false, error: "API key not found." };
  }

  const labelDecision = resolveApiKeyLabel(requestedLabel);
  const now = new Date().toISOString();

  await docRef.update({ label: labelDecision.label, updated_at: now });

  if (labelDecision.rejected) {
    log.info(`Refused rename of key ${keyId}: ${labelDecision.reason}`);
  }

  return {
    ok: true,
    apiKey: toPublicKey({ ...existing, label: labelDecision.label, updated_at: now }),
    labelDecision,
  };
}

export async function revokeApiKey(
  userId: string,
  keyId: string
): Promise<{ ok: true; apiKey: PublicRearvyApiKey } | { ok: false; error: string }> {
  const docRef = keysCollection().doc(keyId);
  const snapshot = await docRef.get();
  const existing = snapshot.exists ? readKeyDoc(snapshot) : null;

  if (!existing || existing.user_id !== userId) {
    return { ok: false, error: "API key not found." };
  }

  const now = new Date().toISOString();
  await docRef.update({ status: "revoked", revoked_at: now, updated_at: now });
  log.info(`Revoked ${REARVY_API_KEY_NAME} ${keyId} for user ${userId}`);

  return { ok: true, apiKey: toPublicKey({ ...existing, status: "revoked", revoked_at: now, updated_at: now }) };
}

export type VerifiedApiKey = {
  id: string;
  userId: string;
  label: string;
  scopes: string[];
};

/**
 * Resolves a plaintext key to its owner. Returns null for anything that is not
 * an active key issued by us — unknown, malformed, or revoked all look alike to
 * the caller.
 */
export async function verifyApiKey(key: string): Promise<VerifiedApiKey | null> {
  if (!isRearvyApiKeyFormat(key)) {
    return null;
  }

  const keyHash = hashRearvyApiKey(key.trim());
  const snapshot = await keysCollection().where("key_hash", "==", keyHash).limit(1).get();

  if (snapshot.empty) {
    return null;
  }

  const record = readKeyDoc(snapshot.docs[0]);
  if (!record || record.status !== "active") {
    return null;
  }

  if (!rearvyApiKeyHashesMatch(record.key_hash, keyHash)) {
    return null;
  }

  return {
    id: record.id,
    userId: record.user_id,
    label: record.label,
    scopes: record.scopes,
  };
}

/** Best-effort usage bookkeeping — never blocks or fails a request. */
export async function recordApiKeyUsage(keyId: string) {
  try {
    await keysCollection()
      .doc(keyId)
      .update({
        last_used_at: new Date().toISOString(),
        request_count: admin.firestore.FieldValue.increment(1),
      });
  } catch (error) {
    log.warn(`Failed to record usage for key ${keyId}:`, error);
  }
}
