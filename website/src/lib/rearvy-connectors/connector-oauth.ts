import { randomBytes } from "crypto";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS, type ConnectorOAuthStateRecord } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import type { ConnectorRuntime } from "./manifest";
import { assertPublicHttpsEndpoint } from "./webhook-executor";

const log = createServerLogger("ConnectorOAuth");

/** A user has ten minutes to finish an authorisation round trip. */
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1_000;

function statesCollection() {
  return adminDb.collection(COLLECTIONS.CONNECTOR_OAUTH_STATES);
}

/**
 * Creates the single-use `state` for one authorisation round trip.
 *
 * The value is 32 bytes of entropy, not the user's id: a `state` that is merely
 * the uid is guessable and replayable, so an attacker could complete their own
 * authorisation into someone else's account. The record also pins the exact
 * capabilities and redirect URI agreed at consent time, so the callback cannot
 * be talked into granting more than the user saw.
 */
export async function createOAuthState(input: {
  userId: string;
  connectorDefinitionId: string;
  grantedCapabilityIds: string[];
  redirectUri: string;
}): Promise<string> {
  const state = randomBytes(32).toString("hex");
  const now = Date.now();

  const record: Omit<ConnectorOAuthStateRecord, "id"> = {
    user_id: input.userId,
    connector_definition_id: input.connectorDefinitionId,
    granted_capability_ids: input.grantedCapabilityIds,
    redirect_uri: input.redirectUri,
    consumed: false,
    expires_at_ms: now + OAUTH_STATE_TTL_MS,
    created_at: new Date(now).toISOString(),
  };

  await statesCollection().doc(state).set(record);
  return state;
}

export type OAuthStateVerdict =
  | { ok: true; state: ConnectorOAuthStateRecord }
  | { ok: false; reason: string };

/**
 * Verifies and burns a `state` in a transaction, so two concurrent callbacks
 * with the same value cannot both succeed.
 */
export async function consumeOAuthState(
  state: unknown,
  userId: string
): Promise<OAuthStateVerdict> {
  if (typeof state !== "string" || !/^[0-9a-f]{64}$/.test(state)) {
    return { ok: false, reason: "state_invalid" };
  }

  const ref = statesCollection().doc(state);

  try {
    return await adminDb.runTransaction(async (transaction) => {
      const doc = await transaction.get(ref);
      if (!doc.exists) {
        return { ok: false as const, reason: "state_unknown" };
      }

      const data = doc.data() as ConnectorOAuthStateRecord;
      if (data.consumed) {
        return { ok: false as const, reason: "state_already_used" };
      }
      if (data.expires_at_ms < Date.now()) {
        return { ok: false as const, reason: "state_expired" };
      }
      // The browser finishing the round trip must be the one that started it.
      if (data.user_id !== userId) {
        return { ok: false as const, reason: "state_mismatch" };
      }

      transaction.update(ref, { consumed: true });
      return { ok: true as const, state: { ...data, id: doc.id } };
    });
  } catch (error) {
    log.error("Unable to consume a connector OAuth state:", error);
    return { ok: false, reason: "state_unavailable" };
  }
}

export type OAuthTokenResponse = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  grantedScopes: string[];
  accountLabel: string | null;
};

function readTokenField(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Exchanges an authorisation code at the publisher's token endpoint.
 *
 * The token URL is publisher-controlled, so it runs through the same SSRF guard
 * as the tool endpoint before anything is sent to it.
 */
export async function exchangeAuthorizationCode(input: {
  runtime: ConnectorRuntime;
  clientSecret: string;
  code: string;
  redirectUri: string;
}): Promise<OAuthTokenResponse> {
  const endpoint = await assertPublicHttpsEndpoint(input.runtime.oauth.tokenUrl);
  if (!endpoint.ok) {
    throw new Error(endpoint.reason);
  }

  const response = await fetch(endpoint.url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: input.runtime.oauth.clientId,
      client_secret: input.clientSecret,
    }).toString(),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Token exchange failed with HTTP ${response.status}.`);
  }

  let payload: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not an object");
    }
    payload = parsed as Record<string, unknown>;
  } catch {
    throw new Error("The token endpoint returned a malformed response.");
  }

  const accessToken = readTokenField(payload, "access_token");
  if (!accessToken) {
    throw new Error("The token endpoint did not return an access token.");
  }

  const expiresInRaw = payload.expires_in;
  const expiresIn =
    typeof expiresInRaw === "number" && Number.isFinite(expiresInRaw)
      ? expiresInRaw
      : Number.parseInt(String(expiresInRaw ?? ""), 10);

  const scopeText = readTokenField(payload, "scope");

  return {
    accessToken,
    refreshToken: readTokenField(payload, "refresh_token"),
    expiresAt: Number.isFinite(expiresIn)
      ? new Date(Date.now() + expiresIn * 1_000).toISOString()
      : null,
    // A provider may grant fewer scopes than were requested; record what it
    // actually gave rather than what was asked for.
    grantedScopes: scopeText ? scopeText.split(/[\s,]+/).filter(Boolean) : [],
    accountLabel:
      readTokenField(payload, "account_label") ??
      readTokenField(payload, "account_name") ??
      null,
  };
}

/** The redirect URI Rearvy registers with every connector, per definition. */
export function connectorRedirectUri(origin: string, connectorDefinitionId: string): string {
  return `${origin.replace(/\/+$/, "")}/api/connectors/${encodeURIComponent(connectorDefinitionId)}/callback`;
}

/**
 * Trades a refresh token for a fresh access token. Publishers that issue
 * long-lived tokens simply never trigger this; those that expire tokens hourly
 * would otherwise break every installation an hour after install.
 */
export async function refreshAccessToken(input: {
  runtime: ConnectorRuntime;
  clientSecret: string;
  refreshToken: string;
}): Promise<OAuthTokenResponse> {
  const endpoint = await assertPublicHttpsEndpoint(input.runtime.oauth.tokenUrl);
  if (!endpoint.ok) {
    throw new Error(endpoint.reason);
  }

  const response = await fetch(endpoint.url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: input.refreshToken,
      client_id: input.runtime.oauth.clientId,
      client_secret: input.clientSecret,
    }).toString(),
  });

  if (!response.ok) {
    throw new Error(`Token refresh failed with HTTP ${response.status}.`);
  }

  const text = await response.text();
  let payload: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not an object");
    }
    payload = parsed as Record<string, unknown>;
  } catch {
    throw new Error("The token endpoint returned a malformed refresh response.");
  }

  const accessToken = readTokenField(payload, "access_token");
  if (!accessToken) {
    throw new Error("The token endpoint did not return a refreshed access token.");
  }

  const expiresInRaw = payload.expires_in;
  const expiresIn =
    typeof expiresInRaw === "number" && Number.isFinite(expiresInRaw)
      ? expiresInRaw
      : Number.parseInt(String(expiresInRaw ?? ""), 10);
  const scopeText = readTokenField(payload, "scope");

  return {
    accessToken,
    // Providers that rotate refresh tokens return a new one; those that do not
    // expect the original to keep working, so the caller retains it.
    refreshToken: readTokenField(payload, "refresh_token"),
    expiresAt: Number.isFinite(expiresIn)
      ? new Date(Date.now() + expiresIn * 1_000).toISOString()
      : null,
    grantedScopes: scopeText ? scopeText.split(/[\s,]+/).filter(Boolean) : [],
    accountLabel: null,
  };
}
