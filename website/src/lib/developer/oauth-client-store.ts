import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS, type DeveloperOAuthClientRecord } from "@/lib/firebase/schema";

export const MAX_OAUTH_APPS_PER_USER = 15;
export const MAX_URIS_PER_APP = 10;

export type PublicDeveloperOAuthClient = Omit<
  DeveloperOAuthClientRecord,
  "client_secret_hash" | "subject_salt"
>;

export type OAuthClientValidationResult =
  | {
      ok: true;
      value: {
        name: string;
        redirect_uris: string[];
        allowed_origins: string[];
      };
    }
  | { ok: false; error: string };

export function parseUriInput(input: unknown): string[] | null {
  if (Array.isArray(input)) {
    const items: string[] = [];
    for (const item of input) {
      if (typeof item !== "string") return null;
      const trimmed = item.trim();
      if (trimmed) items.push(trimmed);
    }
    return Array.from(new Set(items));
  }

  if (typeof input === "string") {
    const items = input
      .split(/[\r\n,]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    return Array.from(new Set(items));
  }

  return null;
}

function isAllowedProtocolAndHost(url: URL): boolean {
  if (url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  if (url.protocol === "http:") {
    return url.hostname === "localhost" || url.hostname === "127.0.0.1";
  }
  return false;
}

function validateRedirectUri(raw: string): { ok: true; uri: string; origin: string } | { ok: false; error: string } {
  if (!raw || raw.length > 2048 || raw.includes("*")) {
    return { ok: false, error: `Invalid redirect URI: ${raw || "(empty)"}` };
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: `Invalid redirect URI: ${raw}` };
  }
  if (!isAllowedProtocolAndHost(url) || url.hash) {
    return {
      ok: false,
      error: `Redirect URI must use https:// (or http://localhost / http://127.0.0.1 for local development) without fragments or credentials: ${raw}`,
    };
  }
  return { ok: true, uri: url.toString(), origin: url.origin };
}

function validateOrigin(raw: string): { ok: true; origin: string } | { ok: false; error: string } {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed || trimmed.length > 512 || trimmed.includes("*")) {
    return { ok: false, error: `Invalid allowed origin: ${raw || "(empty)"}` };
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, error: `Invalid allowed origin: ${raw}` };
  }
  if (!isAllowedProtocolAndHost(url) || url.origin !== trimmed || url.search || url.hash) {
    return {
      ok: false,
      error: `Allowed origin must be an https:// origin (or http://localhost / http://127.0.0.1) with no path, query, or credentials: ${raw}`,
    };
  }
  return { ok: true, origin: url.origin };
}

export function validateOAuthClientInput(input: {
  name: unknown;
  redirectUris: unknown;
  allowedOrigins?: unknown;
}): OAuthClientValidationResult {
  if (typeof input.name !== "string") {
    return { ok: false, error: "Application name is required." };
  }
  const name = input.name.trim();
  if (name.length < 1 || name.length > 80) {
    return { ok: false, error: "Application name must be between 1 and 80 characters." };
  }

  const parsedRedirects = parseUriInput(input.redirectUris);
  if (!parsedRedirects || parsedRedirects.length === 0) {
    return { ok: false, error: "At least one redirect URI is required." };
  }
  if (parsedRedirects.length > MAX_URIS_PER_APP) {
    return { ok: false, error: `Use at most ${MAX_URIS_PER_APP} redirect URIs per application.` };
  }

  const redirectUris: string[] = [];
  const derivedOrigins = new Set<string>();
  for (const raw of parsedRedirects) {
    const check = validateRedirectUri(raw);
    if (!check.ok) return check;
    redirectUris.push(check.uri);
    derivedOrigins.add(check.origin);
  }

  if (input.allowedOrigins !== undefined && input.allowedOrigins !== null) {
    const parsedOrigins = parseUriInput(input.allowedOrigins);
    if (parsedOrigins === null) {
      return { ok: false, error: "Allowed origins must be a string or list of origins." };
    }
    for (const raw of parsedOrigins) {
      const check = validateOrigin(raw);
      if (!check.ok) return check;
      derivedOrigins.add(check.origin);
    }
  }

  const allowedOrigins = Array.from(derivedOrigins);
  if (allowedOrigins.length > MAX_URIS_PER_APP) {
    return { ok: false, error: `Use at most ${MAX_URIS_PER_APP} allowed origins per application.` };
  }

  return {
    ok: true,
    value: {
      name,
      redirect_uris: Array.from(new Set(redirectUris)),
      allowed_origins: allowedOrigins,
    },
  };
}

export function validateOAuthClientPatch(
  existing: Pick<DeveloperOAuthClientRecord, "name" | "redirect_uris" | "allowed_origins" | "enabled">,
  patch: {
    name?: unknown;
    redirectUris?: unknown;
    allowedOrigins?: unknown;
    enabled?: unknown;
    rotateSecret?: unknown;
  }
):
  | {
      ok: true;
      value: {
        name: string;
        redirect_uris: string[];
        allowed_origins: string[];
        enabled: boolean;
        rotateSecret: boolean;
      };
    }
  | { ok: false; error: string } {
  const nextName = patch.name !== undefined ? patch.name : existing.name;
  const nextRedirects = patch.redirectUris !== undefined ? patch.redirectUris : existing.redirect_uris;
  const nextOrigins = patch.allowedOrigins !== undefined ? patch.allowedOrigins : existing.allowed_origins;

  const validated = validateOAuthClientInput({
    name: nextName,
    redirectUris: nextRedirects,
    allowedOrigins: nextOrigins,
  });
  if (!validated.ok) return validated;

  if (patch.enabled !== undefined && typeof patch.enabled !== "boolean") {
    return { ok: false, error: "enabled must be a boolean." };
  }
  if (patch.rotateSecret !== undefined && typeof patch.rotateSecret !== "boolean") {
    return { ok: false, error: "rotateSecret must be a boolean." };
  }

  return {
    ok: true,
    value: {
      ...validated.value,
      enabled: patch.enabled !== undefined ? patch.enabled : existing.enabled,
      rotateSecret: patch.rotateSecret === true,
    },
  };
}

export function hashOAuthSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export function formatOAuthSecretPreview(secret: string): string {
  if (secret.length <= 14) return "rvy_csec_****";
  return `${secret.slice(0, 13)}...${secret.slice(-4)}`;
}

export function generateOAuthClientCredentials() {
  const clientId = `rvy_cid_${randomBytes(18).toString("base64url")}`;
  const clientSecret = `rvy_csec_${randomBytes(24).toString("base64url")}`;
  const subjectSalt = randomBytes(32).toString("base64url");
  return {
    clientId,
    clientSecret,
    clientSecretHash: hashOAuthSecret(clientSecret),
    clientSecretPreview: formatOAuthSecretPreview(clientSecret),
    subjectSalt,
  };
}

export function verifyOAuthClientSecret(
  client: Pick<DeveloperOAuthClientRecord, "client_secret_hash">,
  secret: string
): boolean {
  if (!secret || !client.client_secret_hash) return false;
  const left = Buffer.from(hashOAuthSecret(secret));
  const right = Buffer.from(client.client_secret_hash);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function toPublicDeveloperOAuthClient(
  record: DeveloperOAuthClientRecord
): PublicDeveloperOAuthClient {
  const { client_secret_hash: _hash, subject_salt: _salt, ...rest } = record;
  return rest;
}

function readOAuthClientDoc(
  doc: FirebaseFirestore.QueryDocumentSnapshot | FirebaseFirestore.DocumentSnapshot
): DeveloperOAuthClientRecord | null {
  const data = doc.data();
  if (!data) return null;
  if (
    typeof data.owner_user_id !== "string" ||
    typeof data.name !== "string" ||
    typeof data.client_id !== "string" ||
    typeof data.client_secret_hash !== "string" ||
    typeof data.subject_salt !== "string"
  ) {
    return null;
  }

  return {
    id: doc.id,
    owner_user_id: data.owner_user_id,
    name: data.name,
    client_id: data.client_id,
    client_secret_hash: data.client_secret_hash,
    client_secret_preview:
      typeof data.client_secret_preview === "string" ? data.client_secret_preview : "rvy_csec_****",
    subject_salt: data.subject_salt,
    redirect_uris: Array.isArray(data.redirect_uris)
      ? data.redirect_uris.filter((item): item is string => typeof item === "string")
      : [],
    allowed_origins: Array.isArray(data.allowed_origins)
      ? data.allowed_origins.filter((item): item is string => typeof item === "string")
      : [],
    enabled: data.enabled !== false,
    created_at: typeof data.created_at === "string" ? data.created_at : new Date(0).toISOString(),
    updated_at: typeof data.updated_at === "string" ? data.updated_at : new Date(0).toISOString(),
  };
}

function oauthClientsCollection() {
  return adminDb.collection(COLLECTIONS.OAUTH_CLIENTS);
}

export async function listDeveloperOAuthClients(
  ownerUserId: string
): Promise<PublicDeveloperOAuthClient[]> {
  const snapshot = await oauthClientsCollection()
    .where("owner_user_id", "==", ownerUserId)
    .get();

  return snapshot.docs
    .map(readOAuthClientDoc)
    .filter((record): record is DeveloperOAuthClientRecord => record !== null)
    .sort((left, right) => right.created_at.localeCompare(left.created_at))
    .map(toPublicDeveloperOAuthClient);
}

export async function createDeveloperOAuthClient(
  ownerUserId: string,
  input: { name: unknown; redirectUris: unknown; allowedOrigins?: unknown }
): Promise<
  | { ok: true; app: PublicDeveloperOAuthClient; clientSecret: string }
  | { ok: false; error: string }
> {
  const validated = validateOAuthClientInput(input);
  if (!validated.ok) return validated;

  const existing = await listDeveloperOAuthClients(ownerUserId);
  if (existing.length >= MAX_OAUTH_APPS_PER_USER) {
    return {
      ok: false,
      error: `You can register up to ${MAX_OAUTH_APPS_PER_USER} Rearvy Authentication apps.`,
    };
  }

  const credentials = generateOAuthClientCredentials();
  const now = new Date().toISOString();
  const record: Omit<DeveloperOAuthClientRecord, "id"> = {
    owner_user_id: ownerUserId,
    name: validated.value.name,
    client_id: credentials.clientId,
    client_secret_hash: credentials.clientSecretHash,
    client_secret_preview: credentials.clientSecretPreview,
    subject_salt: credentials.subjectSalt,
    redirect_uris: validated.value.redirect_uris,
    allowed_origins: validated.value.allowed_origins,
    enabled: true,
    created_at: now,
    updated_at: now,
  };

  const docRef = await oauthClientsCollection().add(record);
  return {
    ok: true,
    app: toPublicDeveloperOAuthClient({ ...record, id: docRef.id }),
    clientSecret: credentials.clientSecret,
  };
}

export async function updateDeveloperOAuthClient(
  ownerUserId: string,
  appId: string,
  patch: {
    name?: unknown;
    redirectUris?: unknown;
    allowedOrigins?: unknown;
    enabled?: unknown;
    rotateSecret?: unknown;
  }
): Promise<
  | { ok: true; app: PublicDeveloperOAuthClient; clientSecret?: string }
  | { ok: false; status: 400 | 404; error: string }
> {
  const docRef = oauthClientsCollection().doc(appId);
  const snapshot = await docRef.get();
  const existing = snapshot.exists ? readOAuthClientDoc(snapshot) : null;
  if (!existing || existing.owner_user_id !== ownerUserId) {
    return { ok: false, status: 404, error: "OAuth application not found." };
  }

  const validated = validateOAuthClientPatch(existing, patch);
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }

  const now = new Date().toISOString();
  const updates: Partial<DeveloperOAuthClientRecord> = {
    name: validated.value.name,
    redirect_uris: validated.value.redirect_uris,
    allowed_origins: validated.value.allowed_origins,
    enabled: validated.value.enabled,
    updated_at: now,
  };

  let newSecret: string | undefined;
  if (validated.value.rotateSecret) {
    const rotated = generateOAuthClientCredentials();
    newSecret = rotated.clientSecret;
    updates.client_secret_hash = rotated.clientSecretHash;
    updates.client_secret_preview = rotated.clientSecretPreview;
  }

  await docRef.update(updates);
  return {
    ok: true,
    app: toPublicDeveloperOAuthClient({ ...existing, ...updates }),
    ...(newSecret ? { clientSecret: newSecret } : {}),
  };
}

export async function deleteDeveloperOAuthClient(
  ownerUserId: string,
  appId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const docRef = oauthClientsCollection().doc(appId);
  const snapshot = await docRef.get();
  const existing = snapshot.exists ? readOAuthClientDoc(snapshot) : null;
  if (!existing || existing.owner_user_id !== ownerUserId) {
    return { ok: false, error: "OAuth application not found." };
  }

  await docRef.delete();
  return { ok: true };
}

export async function findEnabledOAuthClientByClientId(
  clientId: string
): Promise<DeveloperOAuthClientRecord | null> {
  if (!clientId || clientId.length > 128) return null;
  const snapshot = await oauthClientsCollection()
    .where("client_id", "==", clientId)
    .limit(1)
    .get();
  if (snapshot.empty) return null;
  const record = readOAuthClientDoc(snapshot.docs[0]);
  if (!record || !record.enabled) return null;
  return record;
}

