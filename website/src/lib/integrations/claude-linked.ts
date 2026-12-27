import "server-only";

import { randomUUID } from "node:crypto";
import { getVercelOidcToken } from "@vercel/oidc";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { adminDb } from "@/lib/firebase/admin";
import type { AuthClaims } from "@/lib/firebase/middleware";
import { resolveRequestTenant, type TenantContext } from "@/lib/tenancy/context";
import {
  CLAUDE_API,
  CLAUDE_ASSERTION_TYPE,
  CLAUDE_AUTH,
  CLAUDE_CALLBACK_PATH,
  CLAUDE_FLOW_TTL,
  claudeAuthorizationRequest,
  claudeAuthorizationUrl,
  claudeOperatorTokenRequest,
  createBilledClaudeModel,
  hashClaudeIdentifier,
  randomClaudeToken,
} from "./claude-protocol";

const configSchema = z.object({
  clientId: z.string().regex(/^clid_[A-Za-z0-9]+$/),
  ruleId: z.string().regex(/^fdrl_[A-Za-z0-9]+$/),
  organizationId: z.string().uuid(),
  serviceAccountId: z.string().regex(/^svac_[A-Za-z0-9]+$/),
  workspaceId: z.string().regex(/^wrkspc_[A-Za-z0-9]+$/).optional(),
  model: z.string().regex(/^claude-[a-z0-9-]+$/),
});
type ClaudeConfig = z.infer<typeof configSchema>;
type ClaudeAccount = { uid: string; email: string | null; claims?: AuthClaims };
type ClaudeLink = {
  profileId?: string;
  connectionId?: string;
  pendingUntil?: number;
  pendingState?: string;
};

export function getClaudeConfig(): ClaudeConfig | null {
  if (process.env.CLAUDE_LINKED_BILLING_ENABLED !== "true") return null;
  const config = configSchema.safeParse({
    clientId: process.env.CLAUDE_OAUTH_CLIENT_ID?.trim(),
    ruleId: process.env.CLAUDE_OPERATOR_FEDERATION_RULE_ID?.trim(),
    organizationId: process.env.CLAUDE_ORGANIZATION_ID?.trim(),
    serviceAccountId: process.env.CLAUDE_OPERATOR_SERVICE_ACCOUNT_ID?.trim(),
    workspaceId: process.env.CLAUDE_OPERATOR_WORKSPACE_ID?.trim() || undefined,
    model: process.env.CLAUDE_LINKED_MODEL?.trim() || "claude-sonnet-5-5",
  });
  return config.success ? config.data : null;
}

export const claudeRedirectUri = `https://www.rearvy.com${CLAUDE_CALLBACK_PATH}`;

export class ClaudeLinkError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function linkRef(config: ClaudeConfig, tenant: TenantContext) {
  return adminDb.collection("claude_billing_links").doc(
    hashClaudeIdentifier(JSON.stringify([config.clientId, tenant.kind, tenant.tenantId]))
  );
}

const transactionRef = (state: string) =>
  adminDb.collection("claude_oauth_transactions").doc(hashClaudeIdentifier(state));

function requireOwner(tenant: TenantContext) {
  if (tenant.role !== "owner") throw new ClaudeLinkError("Only the workspace owner can manage Claude billing.", 403);
}

async function requestJson<T>(
  url: string, headers: Record<string, string>, body: Record<string, unknown>, schema: z.ZodType<T>
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new ClaudeLinkError("Claude is temporarily unavailable. Please try again.", 502);
  }
  const payload: unknown = await response.json().catch(() => null);
  const parsed = schema.safeParse(payload);
  if (!response.ok || !parsed.success) {
    const endpoint = new URL(url);
    console.warn("Claude integration request rejected", {
      host: endpoint.hostname,
      path: endpoint.pathname,
      status: response.status,
      requestId: response.headers.get("request-id"),
    });
    throw new ClaudeLinkError("Claude couldn't complete this request. Check the link or try again.", 502);
  }
  return parsed.data;
}

async function oauthPost<T>(config: ClaudeConfig, path: "par" | "token" | "revoke",
  body: Record<string, unknown>, schema: z.ZodType<T>) {
  const assertion = await getVercelOidcToken({ audience: CLAUDE_AUTH, jti: randomUUID() });
  return requestJson(`${CLAUDE_AUTH}/v1/oauth/${path}`, {}, {
    ...body,
    client_id: config.clientId,
    client_assertion_type: CLAUDE_ASSERTION_TYPE,
    client_assertion: assertion,
  }, schema);
}

let operatorToken: { key: string; value: string; expiresAt: number } | undefined;

async function getOperatorToken(config: ClaudeConfig) {
  const key = JSON.stringify([config.organizationId, config.ruleId, config.serviceAccountId, config.workspaceId]);
  if (operatorToken?.key === key && operatorToken.expiresAt > Date.now() + 60_000) {
    return operatorToken.value;
  }
  const assertion = await getVercelOidcToken({ audience: CLAUDE_AUTH });
  const token = await requestJson(
    `${CLAUDE_API}/v1/oauth/token`,
    { "anthropic-beta": "oauth-2025-04-20,oidc-federation-2026-04-01" },
    claudeOperatorTokenRequest(assertion, config),
    z.object({ access_token: z.string().min(1), expires_in: z.coerce.number().positive() })
  );
  operatorToken = { key, value: token.access_token, expiresAt: Date.now() + token.expires_in * 1000 };
  return token.access_token;
}

export async function getClaudeLink(config: ClaudeConfig, tenant: TenantContext) {
  const doc = await linkRef(config, tenant).get();
  return doc.data() as ClaudeLink | undefined;
}

export async function beginClaudeLink(config: ClaudeConfig, tenant: TenantContext, account: ClaudeAccount) {
  requireOwner(tenant);
  const ref = linkRef(config, tenant);
  const state = randomClaudeToken();
  const stateHash = hashClaudeIdentifier(state);
  const verifier = randomClaudeToken();
  const profile = await adminDb.runTransaction(async (tx) => {
    const link = (await tx.get(ref)).data() as ClaudeLink | undefined;
    if (link?.connectionId) throw new ClaudeLinkError("This workspace already has a Claude organization linked.", 409);
    if (link?.pendingUntil && link.pendingUntil > Date.now()) {
      throw new ClaudeLinkError("A Claude link is already in progress. Finish it or try again in a few minutes.", 409);
    }
    tx.set(ref, { pendingUntil: Date.now() + CLAUDE_FLOW_TTL * 1000, pendingState: stateHash }, { merge: true });
    return link?.profileId;
  });
  try {
    const profileId = profile ?? (await requestJson(`${CLAUDE_API}/v1/user_profiles`, {
      authorization: `Bearer ${await getOperatorToken(config)}`,
      "anthropic-version": "2026-10-21",
    }, {
      name: `Rearvy workspace ${ref.id.slice(0, 12)}`,
      external_user_details: { reference_id: ref.id },
    }, z.object({ id: z.string().regex(/^uprof_[A-Za-z0-9]+$/) }))).id;
    if (!profile) await ref.set({ profileId }, { merge: true });
    const par = await oauthPost(config, "par", claudeAuthorizationRequest({
      redirectUri: claudeRedirectUri, state, verifier, profileId,
    }), z.object({ request_uri: z.string().min(1) }));
    await transactionRef(state).create({
      verifier,
      expiresAt: Timestamp.fromMillis(Date.now() + CLAUDE_FLOW_TTL * 1000),
      linkId: ref.id,
      profileId,
      account: {
        uid: account.uid,
        email: account.claims?.businessId && !account.claims?.memberId ? account.email : null,
        claims: {
          businessId: typeof account.claims?.businessId === "string" ? account.claims.businessId : null,
          memberId: typeof account.claims?.memberId === "string" ? account.claims.memberId : null,
          role: typeof account.claims?.role === "string" ? account.claims.role : null,
        },
      },
    });
    return { url: claudeAuthorizationUrl(config.clientId, par.request_uri), state };
  } catch (error) {
    await releaseClaudeFlow(ref, stateHash);
    throw error;
  }
}

async function releaseClaudeFlow(ref: ReturnType<typeof linkRef>, stateHash: string) {
  await adminDb.runTransaction(async (tx) => {
    if ((await tx.get(ref)).get("pendingState") === stateHash) {
      tx.update(ref, { pendingUntil: FieldValue.delete(), pendingState: FieldValue.delete() });
    }
  });
}

export async function finishClaudeLink(config: ClaudeConfig, state: string, code: string | null) {
  const flowRef = transactionRef(state);
  const stateHash = hashClaudeIdentifier(state);
  const flow = await adminDb.runTransaction(async (tx) => {
    const doc = await tx.get(flowRef);
    if (!doc.exists) return null;
    tx.delete(flowRef);
    const data = doc.data() as {
      account: ClaudeAccount; verifier: string; expiresAt: Timestamp; linkId: string; profileId: string;
    };
    return data.expiresAt.toMillis() > Date.now() ? data : null;
  });
  if (!flow) throw new ClaudeLinkError("This Claude approval has expired. Start again in Rearvy.", 400);
  const tenant = await resolveRequestTenant(flow.account);
  const ref = linkRef(config, tenant);
  if (tenant.role !== "owner" || ref.id !== flow.linkId) {
    throw new ClaudeLinkError("The Rearvy workspace changed. Start again from your workspace.", 403);
  }
  try {
    if (!code) return false;
    await adminDb.runTransaction(async (tx) => {
      const pending = (await tx.get(ref)).data() as ClaudeLink | undefined;
      if (pending?.pendingState !== stateHash || pending.profileId !== flow.profileId) {
        throw new ClaudeLinkError("This Claude approval is no longer current.", 409);
      }
      tx.update(ref, { pendingUntil: Date.now() + 45_000 });
    });
    const token = await oauthPost(config, "token", {
      grant_type: "authorization_code",
      code,
      redirect_uri: claudeRedirectUri,
      code_verifier: flow.verifier,
    }, z.object({ connection_id: z.string().regex(/^ocon_[A-Za-z0-9]+$/) }));
    // The operator token and billing policy authorize inference. No customer credential is retained.
    await ref.update({ connectionId: token.connection_id });
    return true;
  } finally {
    await releaseClaudeFlow(ref, stateHash);
  }
}

export async function unlinkClaude(config: ClaudeConfig, tenant: TenantContext) {
  requireOwner(tenant);
  const ref = linkRef(config, tenant);
  const doc = await ref.get();
  const connectionId = (doc.data() as ClaudeLink | undefined)?.connectionId;
  if (!connectionId) return;
  await oauthPost(config, "revoke", { connection_id: connectionId }, z.object({}));
  await adminDb.runTransaction(async (tx) => {
    if ((await tx.get(ref)).get("connectionId") === connectionId) {
      tx.update(ref, { connectionId: FieldValue.delete() });
    }
  });
}

export async function getLinkedClaudeModel(tenant: TenantContext) {
  const config = getClaudeConfig();
  if (!config) throw new ClaudeLinkError("Claude linking is not available in this deployment.", 503);
  const link = await getClaudeLink(config, tenant);
  if (!link?.connectionId || !link.profileId) {
    throw new ClaudeLinkError("Link a Claude organization before using Claude.", 409);
  }
  const model = createBilledClaudeModel(await getOperatorToken(config), link.profileId, config.model);
  return { model, modelId: config.model };
}
