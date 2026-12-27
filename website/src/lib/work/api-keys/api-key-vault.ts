import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { createSafeHttpGateway } from "@/lib/flows/http";
import type { HttpGateway } from "@/lib/flows/services-types";
import { decrypt, encrypt } from "@/lib/utils/encryption";
import { hostBelongsToSite, LoginVaultError, normalizeSite } from "../logins/login-vault";

/**
 * API keys for any service (OpenAI, Stripe, Notion, a partner's API...) that
 * the owner lets Rearvy use. Same rule as the login vault: a model never holds
 * the secret.
 *
 * - the key is encrypted at rest (AES-256-GCM) and only a handle (name, the
 *   API's domain, how the key is sent, its last four characters) is ever shown
 *   to a model, a client or a log;
 * - the key is read only at the moment a request is sent, and only to a URL on
 *   the key's own domain, over HTTPS, to a public address, without following
 *   redirects, so it cannot be steered to another server;
 * - anything in the response that repeats the key is masked before the model
 *   sees it.
 */

export type ApiKeyPlacement =
  | { kind: "bearer" }
  | { kind: "header"; name: string }
  | { kind: "query"; name: string };

export type ApiKeyHandle = {
  id: string;
  name: string;
  domain: string;
  placement: ApiKeyPlacement;
  /** The last four characters, so the owner can tell keys apart. */
  hint: string;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
};

export class ApiKeyVaultError extends Error {
  constructor(message: string, readonly status = 422) {
    super(message);
    this.name = "ApiKeyVaultError";
  }
}

const MAX_KEYS_PER_OWNER = 100;
const MAX_KEY_LENGTH = 4_096;
const MAX_NAME_LENGTH = 60;
const PARAM_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const FORBIDDEN_HEADERS = new Set(["host", "cookie", "content-length", "connection", "transfer-encoding"]);

function apiKeyId(userId: string, name: string) {
  return `apikey_${createHash("sha256").update(userId).update("\0").update(name.toLowerCase()).digest("hex")}`;
}

function iso(value?: string) {
  const date = value ? new Date(value) : new Date();
  if (!Number.isFinite(date.getTime())) throw new RangeError("Timestamp is invalid.");
  return date.toISOString();
}

export function normalizeKeyName(input: unknown) {
  const name = typeof input === "string" ? input.trim().replace(/\s+/g, " ") : "";
  if (!name || name.length > MAX_NAME_LENGTH || /[\u0000-\u001f]/.test(name)) {
    throw new ApiKeyVaultError("Give the key a short name, such as OpenAI or Stripe.");
  }
  return name;
}

export function normalizeKeyDomain(input: unknown) {
  try {
    return normalizeSite(input);
  } catch (error) {
    if (error instanceof LoginVaultError) {
      throw new ApiKeyVaultError("Enter the API's address, such as api.openai.com.");
    }
    throw error;
  }
}

export function parsePlacement(input: unknown): ApiKeyPlacement {
  const value = (input ?? { kind: "bearer" }) as Record<string, unknown>;
  if (value.kind === "bearer") return { kind: "bearer" };
  if (value.kind === "header" || value.kind === "query") {
    const name = typeof value.name === "string" ? value.name.trim() : "";
    if (!PARAM_NAME.test(name) || (value.kind === "header" && FORBIDDEN_HEADERS.has(name.toLowerCase()))) {
      throw new ApiKeyVaultError(
        value.kind === "header"
          ? "Enter the header the API expects, such as x-api-key."
          : "Enter the query parameter the API expects, such as key."
      );
    }
    return { kind: value.kind, name };
  }
  throw new ApiKeyVaultError("Choose how the key is sent: as a Bearer token, a header, or a query parameter.");
}

function toHandle(id: string, userId: string, data: Record<string, unknown> | undefined): ApiKeyHandle | null {
  if (
    !data ||
    data.user_id !== userId ||
    typeof data.name !== "string" ||
    typeof data.domain !== "string" ||
    typeof data.created_at !== "string"
  ) {
    return null;
  }
  let placement: ApiKeyPlacement;
  try {
    placement = parsePlacement(data.placement);
  } catch {
    return null;
  }
  return {
    id,
    name: data.name,
    domain: data.domain,
    placement,
    hint: typeof data.hint === "string" ? data.hint : "",
    created_at: data.created_at,
    updated_at: typeof data.updated_at === "string" ? data.updated_at : data.created_at,
    last_used_at: typeof data.last_used_at === "string" ? data.last_used_at : null,
  };
}

/** Stores or replaces a key by name. The key never comes back out as text. */
export async function saveApiKey(
  db: Firestore,
  userId: string,
  input: { name: unknown; domain: unknown; key: unknown; placement?: unknown; now?: string }
): Promise<ApiKeyHandle> {
  const name = normalizeKeyName(input.name);
  const domain = normalizeKeyDomain(input.domain);
  const placement = parsePlacement(input.placement);
  const key = typeof input.key === "string" ? input.key.trim() : "";
  if (!key || key.length > MAX_KEY_LENGTH || /[\s\u0000-\u001f]/.test(key)) {
    throw new ApiKeyVaultError("Paste the API key exactly as the service gave it.");
  }
  const now = iso(input.now);
  const id = apiKeyId(userId, name);
  const reference = db.collection(COLLECTIONS.WORK_API_KEYS).doc(id);
  const existing = await reference.get();
  if (!existing.exists) {
    const count = (
      await db.collection(COLLECTIONS.WORK_API_KEYS).where("user_id", "==", userId).limit(MAX_KEYS_PER_OWNER + 1).get()
    ).size;
    if (count >= MAX_KEYS_PER_OWNER) {
      throw new ApiKeyVaultError("You have reached the limit of saved API keys. Delete one first.", 409);
    }
  }
  const previous = existing.data();
  const sealed = encrypt(key);
  const document = {
    user_id: userId,
    name,
    domain,
    placement,
    hint: key.slice(-4),
    secret_encrypted: sealed.encrypted,
    secret_iv: sealed.iv,
    created_at: typeof previous?.created_at === "string" ? previous.created_at : now,
    updated_at: now,
    last_used_at: null,
  };
  await reference.set(document);
  return toHandle(id, userId, document) as ApiKeyHandle;
}

/** Every saved key, without the secret. */
export async function listApiKeyHandles(db: Firestore, userId: string): Promise<ApiKeyHandle[]> {
  const snapshot = await db
    .collection(COLLECTIONS.WORK_API_KEYS)
    .where("user_id", "==", userId)
    .limit(MAX_KEYS_PER_OWNER)
    .get();
  return snapshot.docs
    .flatMap((entry) => {
      const handle = toHandle(entry.id, userId, entry.data());
      return handle ? [handle] : [];
    })
    .sort((left, right) => left.name.localeCompare(right.name));
}

export async function deleteApiKey(db: Firestore, userId: string, id: string) {
  const reference = db.collection(COLLECTIONS.WORK_API_KEYS).doc(id);
  const snapshot = await reference.get();
  if (!toHandle(snapshot.id, userId, snapshot.data())) {
    throw new ApiKeyVaultError("API key not found.", 404);
  }
  await reference.delete();
}

/** The key itself, for the request step only. Never returned to a model or a client. */
async function readApiKeySecret(db: Firestore, userId: string, name: string) {
  const reference = db.collection(COLLECTIONS.WORK_API_KEYS).doc(apiKeyId(userId, normalizeKeyName(name)));
  const snapshot = await reference.get();
  const data = snapshot.data();
  const handle = toHandle(snapshot.id, userId, data);
  if (!handle || typeof data?.secret_encrypted !== "string" || typeof data.secret_iv !== "string") return null;
  try {
    const key = decrypt(data.secret_encrypted, data.secret_iv);
    return key ? { handle, key, reference } : null;
  } catch {
    return null;
  }
}

/** Replaces every occurrence of the key (and its URL-encoded form) with a mask. */
export function maskKey(value: unknown, key: string): unknown {
  if (!key) return value;
  const encoded = encodeURIComponent(key);
  const mask = (text: string) => text.split(key).join("[api key]").split(encoded).join("[api key]");
  if (typeof value === "string") return mask(value);
  if (value === null || typeof value !== "object") return value;
  try {
    return JSON.parse(mask(JSON.stringify(value)));
  } catch {
    return value;
  }
}

export type ApiKeyRequest = {
  keyName: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  query?: Record<string, string>;
  json?: unknown;
  headers?: Record<string, string>;
};

export type ApiKeyResponse = {
  status: number;
  ok: boolean;
  body: unknown;
  url: string;
};

const MAX_RESPONSE_BYTES = 512 * 1024;
const MAX_BODY_CHARS = 40_000;

/**
 * Sends one request to the key's own API with the key attached. Refuses any
 * URL outside the key's domain, anything but HTTPS, and redirects.
 */
export async function requestWithApiKey(
  db: Firestore,
  userId: string,
  request: ApiKeyRequest,
  deps: { gateway?: HttpGateway; now?: () => string } = {}
): Promise<ApiKeyResponse> {
  const secret = await readApiKeySecret(db, userId, request.keyName);
  if (!secret) {
    throw new ApiKeyVaultError(`No saved API key is called "${request.keyName}". Ask the owner to add it in Settings → Accounts.`, 404);
  }
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    throw new ApiKeyVaultError("That is not a valid URL.");
  }
  if (url.protocol !== "https:") throw new ApiKeyVaultError("API keys are only sent over HTTPS.");
  if (url.username || url.password) throw new ApiKeyVaultError("Credentials do not belong in the URL.");
  if (!hostBelongsToSite(url.hostname, secret.handle.domain)) {
    throw new ApiKeyVaultError(
      `The "${secret.handle.name}" key may only be sent to ${secret.handle.domain}, not ${url.hostname}.`,
      403
    );
  }

  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.headers ?? {})) {
    const lower = name.toLowerCase();
    if (FORBIDDEN_HEADERS.has(lower) || lower === "authorization") continue;
    if (secret.handle.placement.kind === "header" && lower === secret.handle.placement.name.toLowerCase()) continue;
    headers[name] = String(value);
  }
  const query: Record<string, string> = { ...(request.query ?? {}) };
  const placement = secret.handle.placement;
  if (placement.kind === "bearer") headers.authorization = `Bearer ${secret.key}`;
  else if (placement.kind === "header") headers[placement.name] = secret.key;
  else query[placement.name] = secret.key;

  const gateway = deps.gateway ?? createSafeHttpGateway();
  const controller = new AbortController();
  const result = await gateway.request({
    method: request.method,
    url: url.toString(),
    headers,
    query,
    body: request.json === undefined ? { kind: "none" } : { kind: "json", value: request.json },
    timeoutMs: 30_000,
    maxBytes: MAX_RESPONSE_BYTES,
    // A redirect could carry the key to another server.
    followRedirects: false,
    responseFormat: "auto",
    signal: controller.signal,
  });

  await secret.reference
    .set({ last_used_at: deps.now?.() ?? new Date().toISOString() }, { merge: true })
    .catch(() => undefined);

  let body = maskKey(result.body, secret.key);
  if (typeof body === "string" && body.length > MAX_BODY_CHARS) {
    body = `${body.slice(0, MAX_BODY_CHARS)}\n[response truncated]`;
  } else if (body && typeof body === "object") {
    const text = JSON.stringify(body);
    if (text.length > MAX_BODY_CHARS) body = `${text.slice(0, MAX_BODY_CHARS)}\n[response truncated]`;
  }
  const responseUrl = new URL(result.url);
  if (placement.kind === "query") responseUrl.searchParams.delete(placement.name);
  return { status: result.status, ok: result.ok, body, url: responseUrl.toString() };
}
