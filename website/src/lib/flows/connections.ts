import type { Firestore } from "firebase-admin/firestore";

import { auth } from "@modelcontextprotocol/sdk/client/auth.js";

import { decryptMcpConnection, encryptMcpConnection } from "@/lib/ai/mcp/connection-secret";
import { isPrivateOrLocalMcpHostname, testMcpServerConnection } from "@/lib/ai/mcp/hub";
import { newOAuthState, readStoredOAuth, StoredMcpOAuthProvider } from "@/lib/ai/mcp/oauth-provider";
import { encrypt } from "@/lib/utils/encryption";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { FlowError } from "./types";

/**
 * App platforms the owner already uses (Composio, Zapier, n8n, or any other
 * MCP server), connected so automations with Full access can act through
 * them: Composio's connected Gmail/LinkedIn/X accounts, Zapier actions, n8n
 * workflows exposed by an MCP Server Trigger. Each is stored as one of the
 * owner's MCP servers with its endpoint encrypted, and is tested before it
 * is kept.
 */

export const CONNECTION_PROVIDERS = ["composio", "zapier", "n8n", "custom"] as const;
export type ConnectionProvider = (typeof CONNECTION_PROVIDERS)[number];

/** The name used when the owner gives none. */
const DEFAULT_NAME: Record<ConnectionProvider, string> = {
  composio: "Composio",
  zapier: "Zapier",
  n8n: "n8n",
  custom: "MCP server",
};

/** Which platform an MCP URL belongs to, so errors and help can be specific. */
export function detectProvider(url: URL): ConnectionProvider {
  const host = url.hostname.toLowerCase();
  if (host === "composio.dev" || host.endsWith(".composio.dev")) return "composio";
  if (host === "zapier.com" || host.endsWith(".zapier.com")) return "zapier";
  if (host.endsWith(".n8n.cloud") || (/n8n/i.test(host) && /\/mcp(-server|-test)?\//.test(url.pathname))) return "n8n";
  return "custom";
}

export function cleanConnectorName(raw: unknown, provider: ConnectionProvider): string {
  const name = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (name.length > 40) throw new FlowError("validation", "Keep the name under 40 characters.");
  return name || DEFAULT_NAME[provider];
}

/**
 * Tool names become `mcp_<prefix>_<tool>`. Connectors get their own `conn_`
 * namespace so a connector named "composio" never collides with Rearvy's
 * built-in Composio tools (`mcp_composio_*`).
 */
export function connectorToolPrefix(name: string): string {
  return `conn_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30) || "server"}`;
}

export type ConnectionView = {
  id: string;
  provider: ConnectionProvider;
  name: string;
  host: string;
  healthy: boolean;
  toolCount: number;
  testedAt: string | null;
};

function readProvider(value: unknown): ConnectionProvider {
  return typeof value === "string" && (CONNECTION_PROVIDERS as readonly string[]).includes(value) ? (value as ConnectionProvider) : "custom";
}

export function cleanEndpoint(raw: unknown): URL {
  const text = typeof raw === "string" ? raw.trim() : "";
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new FlowError("validation", "Paste the full MCP server URL, starting with https://.");
  }
  if (url.protocol !== "https:") throw new FlowError("validation", "The MCP server URL must use https://.");
  if (url.username || url.password) throw new FlowError("validation", "That URL contains a username or password. Use the server's plain MCP URL.");
  if (isPrivateOrLocalMcpHostname(url.hostname)) throw new FlowError("validation", "That URL points to a private or local address.");
  return url;
}

/**
 * Composio's hosted MCP (connect.composio.dev) takes a consumer key (`ck_...`)
 * as `x-consumer-api-key`; Composio project endpoints take a project key
 * (`ak_...`) as `x-api-key`. Zapier, n8n and others take a bearer token.
 */
export function authHeaders(provider: ConnectionProvider, apiKey: unknown, url?: URL): Record<string, string> {
  const key = typeof apiKey === "string" ? apiKey.trim() : "";
  if (!key) return {};
  if (key.length > 2000 || /[\r\n]/.test(key)) throw new FlowError("validation", "That API key does not look right.");
  if (provider !== "composio") return { Authorization: `Bearer ${key}` };
  const consumer = key.startsWith("ck_") || (url?.hostname === "connect.composio.dev" && !key.startsWith("ak_"));
  return consumer ? { "x-consumer-api-key": key } : { "x-api-key": key };
}

const AUTH_FAILURE = /\b(401|403)\b|unauthori[sz]ed|forbidden|authorization required|no authorization/i;

/** A plain reason for a failed connection test, with what to do about it. */
export function explainConnectFailure(provider: ConnectionProvider, name: string, error: string | undefined, hasKey: boolean): string {
  const text = error ?? "";
  if (AUTH_FAILURE.test(text)) {
    if (provider === "composio") {
      return hasKey
        ? "Composio rejected that key. For https://connect.composio.dev/mcp use your consumer key (starts with ck_); for a project MCP URL use your project API key (starts with ak_)."
        : "Composio needs your key. Paste your Composio consumer key (starts with ck_), shown with the MCP URL in your Composio dashboard.";
    }
    return hasKey ? `${name} rejected that token. Check it and try again.` : `${name} refused the connection. Copy the server URL again and retry.`;
  }
  if (/\b404\b|not found/i.test(text)) return `${name} could not find an MCP server at that URL. Copy the URL again from ${name}.`;
  return `Could not connect to ${name}${text ? `: ${text}` : ""}. Check the URL.`;
}

function toView(id: string, data: Record<string, unknown>): ConnectionView {
  const catalog = Array.isArray(data.tool_catalog) ? data.tool_catalog : [];
  let host = "";
  try {
    host = new URL(String(data.url ?? "")).host;
  } catch {
    host = "";
  }
  return {
    id,
    provider: readProvider(data.provider),
    name: String(data.name ?? ""),
    host,
    healthy: data.health_status === "healthy",
    toolCount: catalog.length,
    testedAt: typeof data.last_tested_at === "string" ? data.last_tested_at : null,
  };
}

export async function listConnections(db: Firestore, userId: string): Promise<ConnectionView[]> {
  const snapshot = await db.collection(COLLECTIONS.MCP_SERVERS).where("user_id", "==", userId).get();
  return snapshot.docs
    .filter((doc) => (CONNECTION_PROVIDERS as readonly string[]).includes(String(doc.data().provider)) && doc.data().oauth_pending !== true)
    .map((doc) => toView(doc.id, doc.data()));
}

type Tested = Awaited<ReturnType<typeof testMcpServerConnection>>;
type Transport = "streamable_http" | "sse";

/** Tries the modern transport, then SSE (n8n's MCP Server Trigger has used SSE). */
async function testEndpoint(
  name: string,
  url: URL,
  extra: Pick<Parameters<typeof testMcpServerConnection>[0], "connection_secret" | "authProvider">
): Promise<{ tested: Tested; type: Transport; error: string | undefined }> {
  const transports: Transport[] = url.pathname.endsWith("/sse") ? ["sse"] : ["streamable_http", "sse"];
  let tested: Tested | null = null;
  let firstError: string | undefined;
  let type: Transport = transports[0];
  for (const candidate of transports) {
    type = candidate;
    tested = await testMcpServerConnection({ name, type, url: url.origin, ...extra });
    if (tested.success) break;
    // The first transport's error is the real one; a fallback's error is usually noise.
    firstError ??= tested.error;
    if (AUTH_FAILURE.test(tested.error ?? "")) break;
  }
  return { tested: tested!, type, error: firstError ?? tested?.error };
}

/** A connector with the same name is replaced; others are kept. */
async function removeSameNamed(db: Firestore, userId: string, name: string, keepId?: string) {
  const existing = await db.collection(COLLECTIONS.MCP_SERVERS).where("user_id", "==", userId).get();
  const key = name.toLowerCase();
  await Promise.all(
    existing.docs
      .filter((doc) => doc.id !== keepId && doc.data().provider !== undefined && String(doc.data().name).toLowerCase() === key)
      .map((doc) => doc.ref.delete())
  );
}

function catalogFields(tested: Tested, now: string) {
  return {
    health_status: "healthy",
    latency_ms: tested.latency_ms,
    capabilities: tested.capabilities,
    tool_catalog: tested.tools,
    last_tested_at: now,
    updated_at: now,
  };
}

export type ConnectResult = { connection: ConnectionView } | { signInUrl: string };

/**
 * Connects with a key, or, when the server wants people to sign in (Composio's
 * hosted MCP does), starts an OAuth sign-in and returns the page to send them
 * to. A connection is saved only once it answers with tools.
 */
export async function connect(
  db: Firestore,
  userId: string,
  input: { name?: unknown; url?: unknown; apiKey?: unknown },
  redirectUrl: string
): Promise<ConnectResult> {
  const url = cleanEndpoint(input.url);
  const provider = detectProvider(url);
  const name = cleanConnectorName(input.name, provider);
  const headers = authHeaders(provider, input.apiKey, url);
  const secret = encryptMcpConnection({ url: url.toString(), headers });
  const hasKey = Object.keys(headers).length > 0;

  const { tested, type, error } = await testEndpoint(name, url, { connection_secret: secret });
  if (!tested.success) {
    if (!hasKey && AUTH_FAILURE.test(error ?? "")) return { signInUrl: await startSignIn(db, userId, provider, name, url, redirectUrl) };
    throw new FlowError("validation", explainConnectFailure(provider, name, error, hasKey));
  }
  if (tested.tools.length === 0) throw new FlowError("validation", `${name} answered but offers no tools. Add actions or connected accounts there first.`);

  await removeSameNamed(db, userId, name);
  const now = new Date().toISOString();
  const ref = db.collection(COLLECTIONS.MCP_SERVERS).doc();
  const doc = {
    user_id: userId,
    name,
    tool_prefix: connectorToolPrefix(name),
    provider,
    type,
    url: url.origin,
    connection_secret: secret,
    command: null,
    args: [],
    env: {},
    is_active: true,
    ...catalogFields(tested, now),
    created_at: now,
  };
  await ref.set(doc);
  return { connection: toView(ref.id, doc) };
}

const SIGN_IN_TTL_MS = 15 * 60 * 1000;

async function startSignIn(db: Firestore, userId: string, provider: ConnectionProvider, name: string, url: URL, redirectUrl: string) {
  const state = newOAuthState();
  const now = new Date().toISOString();
  const ref = db.collection(COLLECTIONS.MCP_SERVERS).doc();
  // Inactive until the sign-in finishes, so no chat or automation loads it.
  await ref.set({
    user_id: userId,
    name,
    tool_prefix: connectorToolPrefix(name),
    provider,
    type: "streamable_http",
    url: url.origin,
    connection_secret: encryptMcpConnection({ url: url.toString(), headers: {} }),
    command: null,
    args: [],
    env: {},
    is_active: false,
    oauth_pending: true,
    oauth_state: state,
    oauth_redirect_url: redirectUrl,
    oauth: encrypt(JSON.stringify({})),
    health_status: "unknown",
    created_at: now,
    updated_at: now,
  });
  const oauth = new StoredMcpOAuthProvider(db, ref.id, redirectUrl, state, {});
  try {
    const result = await auth(oauth, { serverUrl: url });
    if (result === "REDIRECT" && oauth.authorizationUrl) return oauth.authorizationUrl.toString();
    throw new Error("the server did not ask for a sign-in");
  } catch (error) {
    await ref.delete();
    throw new FlowError("validation", `${name} sign-in could not start: ${error instanceof Error ? error.message : "unknown error"}.`);
  }
}

/** Completes a sign-in from the OAuth callback; the unguessable state identifies the owner's pending connection. */
export async function finishSignIn(db: Firestore, input: { state: string; code: string }): Promise<ConnectionView> {
  if (!input.state || !input.code) throw new FlowError("validation", "The sign-in was cancelled or did not finish.");
  const pending = await db.collection(COLLECTIONS.MCP_SERVERS).where("oauth_state", "==", input.state).limit(1).get();
  const doc = pending.docs[0];
  const data = doc?.data();
  if (!doc || !data || data.oauth_pending !== true) throw new FlowError("validation", "That sign-in link has already been used or has expired. Start again.");
  const provider = readProvider(data.provider);
  const name = String(data.name || DEFAULT_NAME[provider]);
  const fail = async (message: string) => {
    await doc.ref.delete();
    return new FlowError("validation", message);
  };
  if (Date.now() - new Date(String(data.created_at)).getTime() > SIGN_IN_TTL_MS) throw await fail("The sign-in took too long. Start again.");

  const endpoint = decryptMcpConnection(data.connection_secret);
  const stored = readStoredOAuth(data.oauth);
  if (!endpoint || !stored) throw await fail("The sign-in could not be completed. Start again.");
  const url = new URL(endpoint.url);
  const oauth = new StoredMcpOAuthProvider(db, doc.id, String(data.oauth_redirect_url), input.state, stored);
  try {
    const result = await auth(oauth, { serverUrl: url, authorizationCode: input.code });
    if (result !== "AUTHORIZED") throw new Error("no access token was issued");
  } catch (error) {
    throw await fail(`${name} sign-in failed: ${error instanceof Error ? error.message : "unknown error"}.`);
  }

  const { tested, type, error } = await testEndpoint(name, url, { connection_secret: data.connection_secret, authProvider: oauth });
  if (!tested.success) throw await fail(explainConnectFailure(provider, name, error, true));
  if (tested.tools.length === 0) throw await fail(`${name} answered but offers no tools. Connect some apps there first.`);

  const now = new Date().toISOString();
  await doc.ref.update({ type, is_active: true, oauth_pending: false, oauth_state: null, ...catalogFields(tested, now) });
  await removeSameNamed(db, String(data.user_id), name, doc.id);
  return toView(doc.id, (await doc.ref.get()).data() ?? {});
}

export async function disconnect(db: Firestore, userId: string, id: string) {
  const ref = db.collection(COLLECTIONS.MCP_SERVERS).doc(id);
  const snapshot = await ref.get();
  const data = snapshot.data();
  if (!snapshot.exists || !data || data.user_id !== userId || data.provider === undefined) {
    throw new FlowError("validation", "That connection no longer exists.");
  }
  await ref.delete();
}
