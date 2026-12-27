import { createHash, randomBytes } from "node:crypto";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

export const CLAUDE_AUTH = "https://auth.claude.com";
export const CLAUDE_CALLBACK_ISSUER = "https://identity.anthropic.com/users";
export const CLAUDE_API = "https://api.anthropic.com";
export const CLAUDE_CALLBACK_PATH = "/api/integrations/claude/callback";
export const CLAUDE_FLOW_COOKIE = "__Host-rearvy-claude-link";
export const CLAUDE_FLOW_TTL = 600;
export const CLAUDE_BILLING_BETA = "user-profiles-billing-2026-10-01";
export const CLAUDE_ASSERTION_TYPE = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";

export function claudeOperatorTokenRequest(assertion: string, operator: {
  organizationId: string;
  ruleId: string;
  serviceAccountId: string;
  workspaceId?: string;
}) {
  return {
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion,
    organization_id: operator.organizationId,
    federation_rule_id: operator.ruleId,
    service_account_id: operator.serviceAccountId,
    ...(operator.workspaceId ? { workspace_id: operator.workspaceId } : {}),
  };
}

export const hashClaudeIdentifier = (value: string) => createHash("sha256").update(value).digest("hex");
export const randomClaudeToken = () => randomBytes(32).toString("base64url");

export function claudeAuthorizationRequest(input: {
  redirectUri: string;
  profileId: string;
  state: string;
  verifier: string;
}) {
  return {
    response_type: "code",
    redirect_uri: input.redirectUri,
    scope: "billing:attribution",
    connection_type: "organization_shared",
    connection_auth_target: "platform",
    user_profile_id: input.profileId,
    state: input.state,
    code_challenge: createHash("sha256").update(input.verifier).digest("base64url"),
    code_challenge_method: "S256",
  };
}

export function claudeAuthorizationUrl(clientId: string, requestUri: string): string {
  const url = new URL("/oauth/authorize", CLAUDE_AUTH);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("request_uri", requestUri);
  return url.href;
}

export function claudeCallbackMatches(query: URLSearchParams, cookie: string | undefined): boolean {
  return Boolean(
    cookie && /^[A-Za-z0-9_-]{43}$/.test(cookie) &&
    query.get("state") === cookie && query.get("iss") === CLAUDE_CALLBACK_ISSUER
  );
}

export function claudeFlowCookieValue(state: string, returnToAndroid: boolean): string {
  return returnToAndroid ? `android.${state}` : state;
}

export function parseClaudeFlowCookie(cookie: string | undefined) {
  const returnToAndroid = cookie?.startsWith("android.") ?? false;
  return { state: returnToAndroid ? cookie?.slice("android.".length) : cookie, returnToAndroid };
}

export function billClaudeCustomer(body: Record<string, unknown>) {
  return { ...body, billing_policy: { type: "billing_policy", bill_to: "user_profile" } };
}

export function createBilledClaudeModel(
  token: string, profileId: string, modelId: string, send: typeof fetch = fetch
) {
  const provider = createOpenAICompatible({
    name: "claude",
    apiKey: token,
    baseURL: `${CLAUDE_API}/v1`,
    headers: {
      "anthropic-version": "2026-10-21",
      "anthropic-beta": CLAUDE_BILLING_BETA,
      "anthropic-user-profile-id": profileId,
    },
    transformRequestBody: billClaudeCustomer,
    fetch: (input, init) => send(input, { ...init, redirect: "error" }),
  });
  return provider.chatModel(modelId);
}
