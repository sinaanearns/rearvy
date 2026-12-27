import { createHmac } from "crypto";
import { adminDb } from "@/lib/firebase/admin";
import {
  COLLECTIONS,
  type ConnectorDefinitionRecord,
  type ConnectorInstallationRecord,
  type ConnectorInstallationStatus,
} from "@/lib/firebase/schema";
import { decrypt, encrypt } from "@/lib/utils/encryption";
import { createServerLogger } from "@/lib/server-logger";
import {
  validateConnectorManifest,
  type ConnectorCapability,
  type ConnectorManifest,
} from "./manifest";

const log = createServerLogger("ConnectorInstallationStore");

function installationsCollection() {
  return adminDb.collection(COLLECTIONS.CONNECTOR_INSTALLATIONS);
}

function definitionsCollection() {
  return adminDb.collection(COLLECTIONS.CONNECTOR_DEFINITIONS);
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

const INSTALLATION_STATUSES: ReadonlySet<string> = new Set([
  "pending",
  "active",
  "expired",
  "revoked",
  "error",
]);

function isInstallationStatus(value: unknown): value is ConnectorInstallationStatus {
  return typeof value === "string" && INSTALLATION_STATUSES.has(value);
}

export function normalizeInstallation(
  id: string,
  data: Record<string, unknown>
): ConnectorInstallationRecord | null {
  const userId = readString(data.user_id);
  const definitionId = readString(data.connector_definition_id);
  if (!userId || !definitionId) return null;

  return {
    id,
    user_id: userId,
    connector_definition_id: definitionId,
    connector_id: readString(data.connector_id),
    connector_version: readString(data.connector_version),
    status: isInstallationStatus(data.status) ? data.status : "error",
    access_token_enc: readString(data.access_token_enc),
    token_iv: readString(data.token_iv),
    refresh_token_enc: readString(data.refresh_token_enc) || null,
    refresh_token_iv: readString(data.refresh_token_iv) || null,
    token_expires_at: readString(data.token_expires_at) || null,
    granted_scopes: readStringArray(data.granted_scopes),
    granted_capability_ids: readStringArray(data.granted_capability_ids),
    external_account_label: readString(data.external_account_label) || null,
    last_error: readString(data.last_error) || null,
    last_used_at: readString(data.last_used_at) || null,
    created_at: readString(data.created_at),
    updated_at: readString(data.updated_at),
  };
}

/** Strips every token field. Anything returned to a browser must go through this. */
export function toPublicInstallation(installation: ConnectorInstallationRecord) {
  return {
    id: installation.id,
    connector_definition_id: installation.connector_definition_id,
    connector_id: installation.connector_id,
    connector_version: installation.connector_version,
    status: installation.status,
    granted_scopes: installation.granted_scopes,
    granted_capability_ids: installation.granted_capability_ids,
    external_account_label: installation.external_account_label,
    last_error: installation.last_error,
    last_used_at: installation.last_used_at,
    created_at: installation.created_at,
    updated_at: installation.updated_at,
  };
}

export type LoadedConnectorDefinition = {
  record: ConnectorDefinitionRecord;
  manifest: ConnectorManifest;
};

export type ConnectorHealth = {
  status: "healthy" | "expiring" | "needs_reconnect" | "revoked" | "pending";
  message: string;
  missingScopes: string[];
  action: "none" | "reconnect" | "finish_setup";
};

export function evaluateConnectorHealth(
  installation: ConnectorInstallationRecord,
  requestedScopes: string[] = [],
  now = new Date()
): ConnectorHealth {
  const missingScopes = requestedScopes.filter(
    (scope) => !installation.granted_scopes.includes(scope)
  );
  if (installation.status === "revoked") {
    return {
      status: "revoked",
      message: "This connection was disconnected.",
      missingScopes,
      action: "reconnect",
    };
  }
  if (installation.status === "pending") {
    return {
      status: "pending",
      message: "Finish connecting this account.",
      missingScopes,
      action: "finish_setup",
    };
  }
  if (
    installation.status === "expired" ||
    installation.status === "error" ||
    missingScopes.length > 0
  ) {
    return {
      status: "needs_reconnect",
      message:
        installation.last_error ||
        (missingScopes.length > 0
          ? "Reconnect to grant the permissions this connector needs."
          : "Reconnect this account before using it."),
      missingScopes,
      action: "reconnect",
    };
  }
  if (
    installation.token_expires_at &&
    new Date(installation.token_expires_at).getTime() - now.getTime() <=
      7 * 24 * 60 * 60 * 1_000
  ) {
    return {
      status: "expiring",
      message: "This connection expires within seven days and may need reconnecting.",
      missingScopes,
      action: "reconnect",
    };
  }
  return {
    status: "healthy",
    message: "Connected and ready to use.",
    missingScopes,
    action: "none",
  };
}

/**
 * Loads a definition and re-validates its manifest. Re-validating on read is
 * deliberate: a manifest stored before a schema tightening must not silently
 * keep producing tools under rules it no longer satisfies.
 */
export async function loadConnectorDefinition(
  definitionId: string
): Promise<LoadedConnectorDefinition | null> {
  const doc = await definitionsCollection().doc(definitionId).get();
  if (!doc.exists) return null;

  const data = doc.data() || {};
  const parsed = validateConnectorManifest(data.manifest);
  if (!parsed.success) {
    log.warn(`Connector definition '${definitionId}' has an invalid stored manifest.`);
    return null;
  }

  return {
    record: { id: doc.id, ...data } as ConnectorDefinitionRecord,
    manifest: parsed.data,
  };
}

export async function loadInstallation(
  installationId: string
): Promise<ConnectorInstallationRecord | null> {
  const doc = await installationsCollection().doc(installationId).get();
  if (!doc.exists) return null;
  return normalizeInstallation(doc.id, doc.data() || {});
}

export async function listUserInstallations(
  userId: string,
  options: { status?: ConnectorInstallationStatus } = {}
): Promise<ConnectorInstallationRecord[]> {
  let query = installationsCollection().where("user_id", "==", userId);
  if (options.status) {
    query = query.where("status", "==", options.status);
  }

  const snapshot = await query.get();
  return snapshot.docs
    .map((doc) => normalizeInstallation(doc.id, doc.data()))
    .filter((record): record is ConnectorInstallationRecord => record !== null);
}

export function findCapability(
  manifest: ConnectorManifest,
  capabilityId: string
): ConnectorCapability | null {
  return manifest.capabilities.find((capability) => capability.id === capabilityId) ?? null;
}

/** Decrypts a `{ *_enc, *_iv }` pair, returning null rather than throwing. */
export function decryptSecret(
  encrypted: string | null | undefined,
  iv: string | null | undefined
): string | null {
  if (!encrypted || !iv) return null;
  try {
    return decrypt(encrypted, iv);
  } catch (error) {
    log.error("Unable to decrypt a stored connector secret:", error);
    return null;
  }
}

export function encryptSecret(value: string) {
  const { encrypted, iv } = encrypt(value);
  return { enc: encrypted, iv };
}

/**
 * The stable reference a connector sees instead of the Firebase uid.
 *
 * Derived from the connector's own signing secret, so it is stable for that
 * connector across sessions but cannot be correlated with the same user's
 * identity on any other connector — and cannot be reversed into a Rearvy uid.
 */
export function connectorUserRef(signingSecret: string, userId: string): string {
  return createHmac("sha256", signingSecret).update(`rearvy-user:${userId}`).digest("hex");
}

export async function markInstallationUsed(installationId: string) {
  try {
    await installationsCollection().doc(installationId).update({
      last_used_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
  } catch (error) {
    log.warn(`Unable to stamp last_used_at on installation '${installationId}':`, error);
  }
}

export async function markInstallationError(installationId: string, message: string) {
  try {
    await installationsCollection()
      .doc(installationId)
      .update({
        last_error: message.slice(0, 500),
        updated_at: new Date().toISOString(),
      });
  } catch (error) {
    log.warn(`Unable to record error on installation '${installationId}':`, error);
  }
}

/**
 * Writes back tokens obtained from a refresh. A provider that rotates refresh
 * tokens returns a new one; a provider that does not expects the original to
 * keep working, so `refreshToken: null` leaves the stored one untouched.
 */
export async function persistRefreshedTokens(
  installationId: string,
  tokens: { accessToken: string; refreshToken: string | null; expiresAt: string | null }
) {
  const access = encryptSecret(tokens.accessToken);
  const refresh = tokens.refreshToken ? encryptSecret(tokens.refreshToken) : null;

  await installationsCollection()
    .doc(installationId)
    .update({
      access_token_enc: access.enc,
      token_iv: access.iv,
      ...(refresh ? { refresh_token_enc: refresh.enc, refresh_token_iv: refresh.iv } : {}),
      token_expires_at: tokens.expiresAt,
      status: "active",
      last_error: null,
      updated_at: new Date().toISOString(),
    });
}

/** True when the stored access token is past its expiry (with a small skew). */
export function accessTokenIsExpired(
  expiresAt: string | null,
  skewMs = 60_000
): boolean {
  if (!expiresAt) return false;
  const expiry = new Date(expiresAt).getTime();
  return Number.isFinite(expiry) && expiry - skewMs <= Date.now();
}
