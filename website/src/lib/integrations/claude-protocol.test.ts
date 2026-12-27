import assert from "node:assert/strict";
import test from "node:test";
import { generateText } from "ai";
import {
  billClaudeCustomer,
  CLAUDE_CALLBACK_ISSUER,
  claudeAuthorizationRequest,
  claudeAuthorizationUrl,
  claudeCallbackMatches,
  claudeFlowCookieValue,
  claudeOperatorTokenRequest,
  createBilledClaudeModel,
  parseClaudeFlowCookie,
  randomClaudeToken,
} from "./claude-protocol";

test("Claude operator exchange uses the workload identity grant and only sends a configured workspace", () => {
  const operator = { organizationId: "organization", ruleId: "fdrl_test", serviceAccountId: "svac_test" };
  const tokenRequest = claudeOperatorTokenRequest("assertion", operator);
  assert.deepEqual(tokenRequest, {
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion: "assertion",
    organization_id: "organization",
    federation_rule_id: "fdrl_test",
    service_account_id: "svac_test",
  });
  assert.equal(claudeOperatorTokenRequest("assertion", { ...operator, workspaceId: "wrkspc_test" }).workspace_id,
    "wrkspc_test");
});

test("Claude PAR uses S256 and requests organization billing only", () => {
  const params = claudeAuthorizationRequest({
    redirectUri: "https://www.rearvy.com/api/integrations/claude/callback",
    profileId: "uprof_example",
    state: randomClaudeToken(),
    verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
  });
  assert.equal(params.code_challenge, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  assert.equal(params.code_challenge_method, "S256");
  assert.equal(params.scope, "billing:attribution");
  assert.equal(params.connection_type, "organization_shared");
  assert.equal(params.connection_auth_target, "platform");
  assert.equal("verifier" in params, false);
});

test("Claude redirects only client ID and PAR reference to the official authorization host", () => {
  const url = new URL(claudeAuthorizationUrl("clid_test", "urn:request:test"));
  assert.equal(url.origin, "https://auth.claude.com");
  assert.equal(url.pathname, "/oauth/authorize");
  assert.deepEqual([...url.searchParams], [["client_id", "clid_test"], ["request_uri", "urn:request:test"]]);
});

test("a callback requires the same browser cookie and the configured Claude issuer", () => {
  const state = randomClaudeToken();
  const query = new URLSearchParams({ state, iss: CLAUDE_CALLBACK_ISSUER, code: "example" });
  assert.equal(claudeCallbackMatches(query, state), true);
  assert.equal(claudeCallbackMatches(query, randomClaudeToken()), false);
  assert.equal(claudeCallbackMatches(query, undefined), false);
  query.set("iss", "https://example.com");
  assert.equal(claudeCallbackMatches(query, state), false);
});

test("the Android return route retains the same OAuth state and issuer checks", () => {
  const state = randomClaudeToken();
  const query = new URLSearchParams({ state, iss: CLAUDE_CALLBACK_ISSUER });
  assert.deepEqual(parseClaudeFlowCookie(claudeFlowCookieValue(state, false)), {
    state, returnToAndroid: false,
  });
  const android = parseClaudeFlowCookie(claudeFlowCookieValue(state, true));
  assert.deepEqual(android, { state, returnToAndroid: true });
  assert.equal(claudeCallbackMatches(query, android.state), true);
  assert.equal(claudeCallbackMatches(query, parseClaudeFlowCookie("android.").state), false);
  query.set("state", randomClaudeToken());
  assert.equal(claudeCallbackMatches(query, android.state), false);
});

test("Claude inference always requests customer billing", () => {
  assert.deepEqual(billClaudeCustomer({ stream: true, billing_policy: { bill_to: "self" } }), {
    stream: true,
    billing_policy: { type: "billing_policy", bill_to: "user_profile" },
  });
});

test("the Claude adapter sends the linked profile and billing policy on the model request", async () => {
  let calls = 0;
  const model = createBilledClaudeModel("test-workload-token", "uprof_test", "claude-sonnet-5-5",
    async (url, init) => {
      calls++;
      assert.equal(String(url), "https://api.anthropic.com/v1/chat/completions");
      assert.equal(init?.redirect, "error");
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("authorization"), "Bearer test-workload-token");
      assert.equal(headers.get("anthropic-user-profile-id"), "uprof_test");
      assert.equal(headers.get("anthropic-beta"), "user-profiles-billing-2026-10-01");
      assert.deepEqual(JSON.parse(String(init?.body)).billing_policy, {
        type: "billing_policy", bill_to: "user_profile",
      });
      return Response.json({
        id: "example",
        model: "claude-sonnet-5-5",
        choices: [{ index: 0, message: { role: "assistant", content: "Hello" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
      });
    }
  );
  assert.equal((await generateText({ model, prompt: "Say hello", maxRetries: 0 })).text, "Hello");
  assert.equal(calls, 1);
});
