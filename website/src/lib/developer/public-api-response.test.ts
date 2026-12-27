import assert from "node:assert/strict";
import test from "node:test";

import {
  PublicApiBodyError,
  publicApiJson,
  readPublicApiJson,
} from "./public-api-response.ts";

test("public API JSON parsing requires an object body", async () => {
  await assert.rejects(
    () =>
      readPublicApiJson(
        new Request("https://rearvy.test/api/v1/test", {
          method: "POST",
          body: JSON.stringify(["not", "an", "object"]),
        })
      ),
    (error: unknown) =>
      error instanceof PublicApiBodyError && error.code === "invalid_request"
  );
});

test("public API JSON parsing rejects oversized bodies before parsing", async () => {
  await assert.rejects(
    () =>
      readPublicApiJson(
        new Request("https://rearvy.test/api/v1/test", {
          method: "POST",
          headers: { "Content-Length": "20" },
          body: JSON.stringify({ ok: true }),
        }),
        10
      ),
    (error: unknown) =>
      error instanceof PublicApiBodyError && error.status === 413
  );
});

test("public API JSON responses carry version and correlation headers", () => {
  const response = publicApiJson(
    { ok: true },
    { requestId: "client-request-123" }
  );

  assert.equal(response.headers.get("x-request-id"), "client-request-123");
  assert.equal(response.headers.get("x-rearvy-api-version"), "v1");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
});

test("paid work refused beyond the request's hold is a 402, not an internal error", async () => {
  const { publicApiErrorResponse } = await import("./public-api-response.ts");
  const { ApiUsageBudgetExceededError } = await import("./api-usage-meter.ts");
  const response = publicApiErrorResponse(new ApiUsageBudgetExceededError(), "Failed.");
  assert.equal(response.status, 402);
  const body = (await response.json()) as { error: { type: string } };
  assert.equal(body.error.type, "credit_hold_exceeded");
});
