import assert from "node:assert/strict";
import test from "node:test";

import { normalizeApiBaseUrl, verifyPublicApi } from "./verify-public-api.mjs";

const responseHeaders = {
  "content-type": "application/json",
  "strict-transport-security": "max-age=63072000; includeSubDomains; preload",
  "x-content-type-options": "nosniff",
  "x-rearvy-api-version": "v1",
  "x-rearvy-web": "1",
  "x-request-id": "smoke-request-id",
};

function json(status, body, headers = responseHeaders) {
  return new Response(JSON.stringify(body), { status, headers });
}

const MISSING_KEY = { error: { type: "missing_api_key", message: "Provide a key." } };
const REARVY_CATALOG = {
  object: "list",
  data: [{ id: "rearvy", name: "Rearvy", owned_by: "Rearvy" }],
};

/**
 * A fake deployment that follows the real contract: every /api/v1 operation
 * except the OpenAPI document answers 401 missing_api_key without a key.
 */
function fakeDeployment({ catalog = REARVY_CATALOG, modelsWithKey } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(url);
    const authorization = new Headers(init.headers).get("authorization");
    calls.push({ path: parsed.pathname, authorization });

    if (parsed.pathname === "/api/health") return json(200, { status: "ok" });
    if (parsed.pathname === "/api/v1/openapi.json") {
      return json(200, {
        openapi: "3.1.0",
        paths: { "/api/v1/models": {}, "/api/v1/chat/completions": {} },
      });
    }
    if (!authorization) return json(401, MISSING_KEY);

    if (parsed.pathname === "/api/v1/models") return modelsWithKey ?? json(200, catalog);
    if (parsed.pathname === "/api/v1/key") {
      return json(200, { issuer: "Rearvy", label: "Smoke", scopes: ["models"] });
    }
    if (parsed.pathname === "/api/v1/tools") return json(200, { object: "list", data: [] });
    throw new Error(`Unexpected path ${parsed.pathname}`);
  };
  return { calls, fetchImpl };
}

test("rejects clear-text remote origins before a credential can be sent", () => {
  assert.throws(() => normalizeApiBaseUrl("http://example.com"), /HTTPS/);
  assert.equal(normalizeApiBaseUrl("http://127.0.0.1:3000/"), "http://127.0.0.1:3000");
  assert.equal(normalizeApiBaseUrl("https://www.rearvy.com/path"), "https://www.rearvy.com");
});

test("checks the public contract and authentication boundaries without a key", async () => {
  const { calls, fetchImpl } = fakeDeployment();

  const result = await verifyPublicApi({ baseUrl: "https://rearvy.test", fetchImpl });

  assert.equal(result.ok, true);
  assert.deepEqual(calls.map((call) => call.path), [
    "/api/health",
    "/api/v1/openapi.json",
    "/api/v1/models",
    "/api/v1/key",
  ]);
  assert.ok(calls.every((call) => call.authorization === null));
  assert.deepEqual(
    result.checks.map((check) => [check.name, check.status]),
    [
      ["health", 200],
      ["contract", 200],
      ["models auth boundary", 401],
      ["auth boundary", 401],
    ]
  );
});

test("fails when the model catalog is readable without a key", async () => {
  const { fetchImpl: base } = fakeDeployment();
  const fetchImpl = async (url, init) =>
    new URL(url).pathname === "/api/v1/models" ? json(200, REARVY_CATALOG) : base(url, init);

  await assert.rejects(
    verifyPublicApi({ baseUrl: "https://rearvy.test", fetchImpl }),
    /\/api\/v1\/models without a key returned HTTP 200, expected 401/
  );
});

test("uses an optional key only for read-only authenticated checks", async () => {
  const secret = "rvy_test-secret-that-must-not-be-logged";
  const { calls, fetchImpl } = fakeDeployment();

  const result = await verifyPublicApi({ baseUrl: "https://rearvy.test", apiKey: secret, fetchImpl });

  assert.equal(result.ok, true);
  assert.deepEqual(calls.slice(-3), [
    { path: "/api/v1/key", authorization: `Bearer ${secret}` },
    { path: "/api/v1/models", authorization: `Bearer ${secret}` },
    { path: "/api/v1/tools", authorization: `Bearer ${secret}` },
  ]);
  assert.ok(result.checks.some((check) => check.name === "models" && check.status === 200));
  assert.equal(JSON.stringify(result).includes(secret), false);
  assert.equal(calls.some((call) => call.path.includes("automations") || call.path.includes("documents")), false);
});

test("accepts a key without the models scope as a scope boundary", async () => {
  const { fetchImpl } = fakeDeployment({
    modelsWithKey: json(403, { error: { type: "insufficient_scope", message: "No models scope." } }),
  });

  const result = await verifyPublicApi({ baseUrl: "https://rearvy.test", apiKey: "rvy_scoped", fetchImpl });

  assert.ok(result.checks.some((check) => check.name === "model scope boundary" && check.status === 403));
});

test("rejects a public catalog that contains more than Rearvy", async () => {
  const { fetchImpl } = fakeDeployment({
    catalog: {
      object: "list",
      data: [
        { id: "rearvy", name: "Rearvy", owned_by: "Rearvy" },
        { id: "legacy-model", name: "Legacy", owned_by: "Rearvy" },
      ],
    },
  });

  await assert.rejects(
    verifyPublicApi({ baseUrl: "https://rearvy.test", apiKey: "rvy_smoke", fetchImpl }),
    /exactly one model/
  );
});
