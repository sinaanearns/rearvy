import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  ANONYMOUS_API_SCOPES,
  anonymousInferenceEnabled,
  anonymousRateLimitKey,
  requirePublicApiAccess,
  requireRearvyApiKey,
} from "./api-auth";
import { PUBLIC_API_RATE_LIMITS } from "./public-api-rate-limit";
import {
  PUBLIC_API_CHAT_TOOL_NAMES,
  PUBLIC_API_DIRECT_TOOL_NAMES,
} from "./public-api-tool-policy";

function requestWith(headers: Record<string, string>) {
  return { headers: new Headers(headers) } as never;
}

describe("Anonymous scopes", () => {
  test("cover model inference only", () => {
    assert.deepEqual([...ANONYMOUS_API_SCOPES].sort(), ["chat", "models", "vision"]);
  });

  test("never include anything that reaches a Rearvy account's own data", () => {
    // An anonymous caller has no account, so tools, knowledge, and automations
    // must be unreachable. The routes serving those also still require a key.
    for (const scope of ["tools", "knowledge", "automations"]) {
      assert.equal(
        ANONYMOUS_API_SCOPES.includes(scope as never),
        false,
        `${scope} must not be anonymous`
      );
    }
  });

  test("cannot reach any tool, since no tool name is anonymous-scoped", () => {
    const toolNames = [...PUBLIC_API_CHAT_TOOL_NAMES, ...PUBLIC_API_DIRECT_TOOL_NAMES];
    assert.ok(toolNames.length > 0, "tool policy should not be empty");
    assert.equal(ANONYMOUS_API_SCOPES.includes("tools" as never), false);
  });
});

describe("Anonymous rate limiting", () => {
  test("is far tighter than the authenticated inference bucket", () => {
    const anonymous = PUBLIC_API_RATE_LIMITS.anonymous_inference;
    const authenticated = PUBLIC_API_RATE_LIMITS.inference;

    assert.ok(anonymous.minute < authenticated.minute);
    assert.ok(anonymous.day < authenticated.day);
  });

  test("keys off the forwarded client address", () => {
    assert.equal(
      anonymousRateLimitKey(requestWith({ "x-forwarded-for": "203.0.113.9" })),
      "anon:203.0.113.9"
    );
  });

  test("uses the first hop of a forwarded chain", () => {
    assert.equal(
      anonymousRateLimitKey(
        requestWith({ "x-forwarded-for": "203.0.113.9, 70.41.3.18, 150.172.238.178" })
      ),
      "anon:203.0.113.9"
    );
  });

  test("falls back to x-real-ip, then to a shared bucket", () => {
    assert.equal(anonymousRateLimitKey(requestWith({ "x-real-ip": "198.51.100.7" })), "anon:198.51.100.7");
    // Unattributable traffic shares one bucket rather than escaping limits.
    assert.equal(anonymousRateLimitKey(requestWith({})), "anon:unknown");
  });
});

describe("Anonymous inference sandbox switch", () => {
  test("is off by default so API credit cannot be bypassed", () => {
    assert.equal(anonymousInferenceEnabled({}), false);
  });

  test("does not treat a legacy off value as an opt-in", () => {
    assert.equal(anonymousInferenceEnabled({ REARVY_ANONYMOUS_INFERENCE: "0" }), false);
  });

  test("requires the explicit sandbox opt-in", () => {
    assert.equal(anonymousInferenceEnabled({ REARVY_ANONYMOUS_INFERENCE: "1" }), true);
    assert.equal(anonymousInferenceEnabled({ REARVY_ANONYMOUS_INFERENCE: "" }), false);
  });
});

test("authentication failures preserve a safe caller request id", async () => {
  const result = await requireRearvyApiKey(
    requestWith({ "x-request-id": "client-auth-check-17" })
  );

  assert.ok(result.error);
  assert.equal(result.requestId, "client-auth-check-17");
  assert.equal(result.error.headers.get("x-request-id"), "client-auth-check-17");
  assert.equal(result.error.headers.get("x-rearvy-api-version"), "v1");
});

test("a malformed supplied credential fails closed instead of becoming anonymous", async () => {
  const result = await requirePublicApiAccess(
    requestWith({ authorization: "Bearer rvy_not-a-valid-key" }),
    { requiredScope: "chat", rateLimitBucket: "inference" }
  );

  assert.ok(result.error);
  assert.equal(result.error.status, 401);
  assert.equal((await result.error.json()).error.type, "invalid_api_key");
});
