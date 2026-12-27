import { createHmac, timingSafeEqual } from "crypto";
import { lookup } from "dns/promises";
import { isPrivateOrLocalMcpHostname } from "@/lib/ai/mcp/hub";
import { checkPublicApiRateLimit } from "@/lib/developer/public-api-rate-limit";
import { writeAuditEvent } from "@/lib/audit/writer";
import { createServerLogger } from "@/lib/server-logger";
import type { CapabilityRisk } from "./manifest";
import {
  accessTokenIsExpired,
  connectorUserRef,
  decryptSecret,
  findCapability,
  loadConnectorDefinition,
  loadInstallation,
  markInstallationError,
  markInstallationUsed,
  persistRefreshedTokens,
} from "./installation-store";
import { refreshAccessToken } from "./connector-oauth";

const log = createServerLogger("ConnectorWebhookExecutor");

/** Third-party endpoints get one timeout budget, matching the MCP hub's. */
export const CONNECTOR_CALL_TIMEOUT_MS = 30_000;

/** A connector cannot flood a chat turn's context with an unbounded payload. */
export const CONNECTOR_MAX_RESPONSE_BYTES = 256 * 1024;

/**
 * Read calls are safe to repeat, so a transient failure gets one retry.
 * Anything that changes state on the far side is attempted exactly once — a
 * retried "create invoice" is a duplicate invoice, and the connector's own
 * idempotency handling is not something Rearvy can assume.
 */
export function attemptsForRisk(risk: CapabilityRisk): number {
  return risk === "read" ? 2 : 1;
}

export type ConnectorCallFailure = {
  isError: true;
  content: Array<{ type: "text"; text: string }>;
};

/**
 * Mirrors the failure shape `lib/ai/mcp/hub.ts` returns for MCP tools so the
 * model reacts to a broken connector identically regardless of transport.
 */
export function connectorFailure(text: string): ConnectorCallFailure {
  return { isError: true, content: [{ type: "text", text }] };
}

export type EndpointVerdict = { ok: true; url: URL } | { ok: false; reason: string };

/**
 * Blocks server-side request forgery before Rearvy calls a publisher-controlled
 * URL: HTTPS only, no embedded credentials, and neither the hostname nor the
 * address it resolves to may be private, loopback, link-local, or multicast.
 *
 * Resolution is checked in addition to the literal hostname because a manifest
 * may legitimately point at a public DNS name that an attacker has pointed at
 * 169.254.169.254. A residual TOCTOU window remains between this lookup and
 * fetch's own resolution; closing it fully needs a pinned-IP agent, which is
 * tracked separately.
 */
export async function assertPublicHttpsEndpoint(rawUrl: string): Promise<EndpointVerdict> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "The connector endpoint is not a valid URL." };
  }

  if (url.protocol !== "https:") {
    return { ok: false, reason: "The connector endpoint must use HTTPS." };
  }

  if (url.username || url.password) {
    return { ok: false, reason: "The connector endpoint must not embed credentials." };
  }

  if (isPrivateOrLocalMcpHostname(url.hostname)) {
    return {
      ok: false,
      reason: "The connector endpoint cannot target a local or private address.",
    };
  }

  try {
    const resolved = await lookup(url.hostname, { all: true });
    const privateHit = resolved.find((entry) => isPrivateOrLocalMcpHostname(entry.address));
    if (privateHit) {
      return {
        ok: false,
        reason: "The connector endpoint resolves to a local or private address.",
      };
    }
  } catch {
    return { ok: false, reason: "The connector endpoint hostname could not be resolved." };
  }

  return { ok: true, url };
}

/**
 * The value Rearvy sends as `X-Rearvy-Signature`. The timestamp is inside the
 * signed string so a captured request cannot be replayed later against a
 * publisher who checks freshness.
 */
export function connectorSignature(
  signingSecret: string,
  timestampSeconds: number,
  body: string
): string {
  const digest = createHmac("sha256", signingSecret)
    .update(`${timestampSeconds}.${body}`)
    .digest("hex");
  return `sha256=${digest}`;
}

/**
 * Constant-time comparison of a received signature against the expected one.
 * Exported so a publisher's own reference implementation — and the stub server
 * used in end-to-end tests — can verify the same way.
 */
export function connectorSignatureMatches(expected: string, received: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(received, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Reads at most `CONNECTOR_MAX_RESPONSE_BYTES` from the response body, aborting
 * a stream that keeps going. Reading `response.text()` on an unbounded body
 * would let one connector exhaust server memory.
 */
export async function readCappedBody(response: Response): Promise<
  { ok: true; text: string } | { ok: false; reason: string }
> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > CONNECTOR_MAX_RESPONSE_BYTES) {
    return { ok: false, reason: "The connector returned a response that is too large." };
  }

  if (!response.body) {
    return { ok: true, text: "" };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      total += value.byteLength;
      if (total > CONNECTOR_MAX_RESPONSE_BYTES) {
        await reader.cancel();
        return { ok: false, reason: "The connector returned a response that is too large." };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return { ok: true, text: Buffer.concat(chunks).toString("utf8") };
}

export type ConnectorCallPayload = {
  connector_id: string;
  connector_version: string;
  capability_id: string;
  arguments: Record<string, unknown>;
  rearvy_user_ref: string;
  invocation_id: string;
};

export type SignedConnectorResponse = {
  status: number;
  headers: Headers;
  text: string;
};

/**
 * The signed transport every Rearvy-to-publisher call shares: the HMAC over
 * `<timestamp>.<body>`, the timestamp and idempotency headers, no redirects, a
 * timeout, and a capped response read. OAuth webhook connectors authenticate
 * with a per-user bearer token; services registered through a setup package
 * authenticate with their dedicated API key in the header they declared.
 *
 * Returns the raw status and body so each contract applies its own error
 * mapping. Throws only for transport failures and oversized responses. Callers
 * must have validated `url` with `assertPublicHttpsEndpoint` first.
 */
export async function sendSignedConnectorRequest(input: {
  url: URL;
  signingSecret: string;
  authorization: { header: string; value: string };
  idempotencyKey: string;
  body: string;
  timeoutMs?: number;
}): Promise<SignedConnectorResponse> {
  const timestampSeconds = Math.floor(Date.now() / 1_000);

  const response = await fetch(input.url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(input.timeoutMs ?? CONNECTOR_CALL_TIMEOUT_MS),
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      [input.authorization.header]: input.authorization.value,
      "User-Agent": "Rearvy-Connector/1.0",
      "X-Rearvy-Signature": connectorSignature(input.signingSecret, timestampSeconds, input.body),
      "X-Rearvy-Timestamp": String(timestampSeconds),
      "Idempotency-Key": input.idempotencyKey,
    },
    body: input.body,
  });

  const capped = await readCappedBody(response);
  if (!capped.ok) {
    throw new Error(capped.reason);
  }

  return { status: response.status, headers: response.headers, text: capped.text };
}

/**
 * Performs one signed HTTP call to a publisher's endpoint and returns the parsed
 * output.
 *
 * Split out from `invokeConnectorCapability` so the wire contract — signature,
 * headers, body shape, response cap, and error mapping — can be exercised
 * against a real server in tests, independently of Firestore and of the
 * ownership and permission checks that gate it. Callers are responsible for
 * having validated `url` with `assertPublicHttpsEndpoint` first; this function
 * performs no policy checks of its own.
 */
export async function performConnectorCall(input: {
  url: URL;
  signingSecret: string;
  accessToken: string;
  payload: ConnectorCallPayload;
  platformName: string;
  timeoutMs?: number;
}): Promise<Record<string, unknown>> {
  const response = await sendSignedConnectorRequest({
    url: input.url,
    signingSecret: input.signingSecret,
    authorization: { header: "Authorization", value: `Bearer ${input.accessToken}` },
    idempotencyKey: input.payload.invocation_id,
    body: JSON.stringify(input.payload),
    timeoutMs: input.timeoutMs,
  });

  if (response.status < 200 || response.status >= 300) {
    throw new Error(
      `${input.platformName} returned HTTP ${response.status}.` +
        (response.status === 401 || response.status === 403
          ? " Reconnect the connector to refresh its authorisation."
          : "")
    );
  }

  let parsed: unknown;
  try {
    parsed = response.text ? JSON.parse(response.text) : {};
  } catch {
    throw new Error(`${input.platformName} returned a malformed JSON response.`);
  }

  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : { result: parsed };
}

export type ConnectorInvocation = {
  userId: string;
  installationId: string;
  capabilityId: string;
  arguments: Record<string, unknown>;
  invocationId: string;
};

export type ConnectorInvocationResult = {
  output: Record<string, unknown>;
  durationMs: number;
};

/**
 * Executes one capability against a publisher's HTTPS endpoint.
 *
 * Ownership, installation status, publication status, capability grants, the
 * SSRF guard, rate limiting, and the response cap are all enforced here, so no
 * caller can reach a third-party platform without passing them. Throws on any
 * refusal; transport-level failures are returned to the model as a
 * `connectorFailure` payload by the tool wrapper instead.
 */
export async function invokeConnectorCapability(
  request: ConnectorInvocation
): Promise<ConnectorInvocationResult> {
  const startedAt = Date.now();

  const installation = await loadInstallation(request.installationId);
  if (!installation) {
    throw new Error("This connector is no longer installed.");
  }
  if (installation.user_id !== request.userId) {
    throw new Error("This connector installation belongs to a different account.");
  }
  if (installation.status !== "active") {
    throw new Error(
      installation.status === "expired"
        ? "This connector's authorisation has expired. Reconnect it to use its tools."
        : "This connector is not connected. Reconnect it to use its tools."
    );
  }

  const definition = await loadConnectorDefinition(installation.connector_definition_id);
  if (!definition) {
    throw new Error("This connector's definition is no longer available.");
  }
  if (definition.record.lifecycle_status !== "published") {
    throw new Error("This connector is not published and cannot be called.");
  }

  const capability = findCapability(definition.manifest, request.capabilityId);
  if (!capability) {
    throw new Error(
      `'${request.capabilityId}' is no longer offered by ${definition.manifest.displayName}.`
    );
  }
  if (!installation.granted_capability_ids.includes(capability.id)) {
    throw new Error(
      `'${capability.name}' was not granted when ${definition.manifest.displayName} was installed.`
    );
  }

  const runtime = definition.manifest.runtime;
  if (!runtime) {
    throw new Error("This connector does not declare a callable endpoint.");
  }

  const endpoint = await assertPublicHttpsEndpoint(runtime.toolEndpoint);
  if (!endpoint.ok) {
    await markInstallationError(installation.id, endpoint.reason);
    throw new Error(endpoint.reason);
  }

  const signingSecret = decryptSecret(
    definition.record.signing_secret_enc,
    definition.record.signing_secret_iv
  );
  if (!signingSecret) {
    throw new Error("This connector is missing its signing secret and cannot be called.");
  }

  let accessToken = decryptSecret(installation.access_token_enc, installation.token_iv);
  if (!accessToken) {
    await markInstallationError(installation.id, "Stored access token could not be read.");
    throw new Error("This connector's saved authorisation could not be read. Reconnect it.");
  }

  // An expired token is the ordinary case for providers with short-lived
  // credentials, so refresh rather than failing the user's request.
  if (accessTokenIsExpired(installation.token_expires_at)) {
    const refreshToken = decryptSecret(
      installation.refresh_token_enc,
      installation.refresh_token_iv
    );
    const clientSecret = decryptSecret(
      definition.record.oauth_client_secret_enc,
      definition.record.oauth_client_secret_iv
    );

    if (!refreshToken || !clientSecret) {
      await markInstallationError(installation.id, "Access token expired and cannot be refreshed.");
      throw new Error(
        `${definition.manifest.displayName} needs to be reconnected — its authorisation has expired.`
      );
    }

    try {
      const refreshed = await refreshAccessToken({
        runtime,
        clientSecret,
        refreshToken,
      });
      await persistRefreshedTokens(installation.id, {
        accessToken: refreshed.accessToken,
        refreshToken: refreshed.refreshToken,
        expiresAt: refreshed.expiresAt,
      });
      accessToken = refreshed.accessToken;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await markInstallationError(installation.id, message);
      throw new Error(
        `${definition.manifest.displayName} could not refresh its authorisation. Reconnect it.`
      );
    }
  }

  const rateLimit = await checkPublicApiRateLimit(
    installation.id,
    capability.risk === "read" ? "read" : "write"
  );
  if (!rateLimit.success) {
    throw new Error(
      `${definition.manifest.displayName} is being called too often. Try again in ${rateLimit.retryAfterSeconds}s.`
    );
  }

  const payload: ConnectorCallPayload = {
    connector_id: definition.manifest.id,
    connector_version: definition.manifest.version,
    capability_id: capability.id,
    arguments: request.arguments,
    rearvy_user_ref: connectorUserRef(signingSecret, installation.user_id),
    invocation_id: request.invocationId,
  };

  const attempts = attemptsForRisk(capability.risk);
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const output = await performConnectorCall({
        url: endpoint.url,
        signingSecret,
        accessToken,
        payload,
        platformName: definition.manifest.displayName,
      });

      void markInstallationUsed(installation.id);

      if (capability.risk !== "read") {
        void writeAuditEvent({
          userId: installation.user_id,
          category: "connector",
          action: `connector.${capability.risk}`,
          resourceId: `${definition.manifest.id}/${capability.id}`,
          severity: capability.risk === "destructive" ? "high" : "medium",
          metadata: {
            connector_version: definition.manifest.version,
            installation_id: installation.id,
            invocation_id: request.invocationId,
          },
        });
      }

      return { output, durationMs: Date.now() - startedAt };
    } catch (error) {
      lastError = error;
      if (attempt >= attempts) break;
      log.warn(
        `Connector '${definition.manifest.id}' capability '${capability.id}' attempt ${attempt} failed; retrying...`,
        error
      );
      await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
    }
  }

  const message = lastError instanceof Error ? lastError.message : String(lastError);
  await markInstallationError(installation.id, message);
  throw new Error(message);
}
