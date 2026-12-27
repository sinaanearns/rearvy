import assert from "node:assert/strict";
import test from "node:test";

import {
  PUBLIC_API_VERSION,
  publicApiRequestHeaders,
  resolvePublicApiRequestId,
} from "./public-api-request-context";

test("keeps a safe caller request id for cross-system tracing", () => {
  const headers = new Headers({ "x-request-id": "client.req-42:attempt_2" });
  assert.equal(resolvePublicApiRequestId(headers, () => "generated"), "client.req-42:attempt_2");
});

test("replaces unsafe or oversized request ids", () => {
  assert.equal(
    resolvePublicApiRequestId(new Headers({ "x-request-id": "contains/a/slash" }), () => "generated-1"),
    "generated-1"
  );
  assert.equal(
    resolvePublicApiRequestId(new Headers({ "x-request-id": "x".repeat(129) }), () => "generated-2"),
    "generated-2"
  );
});

test("returns stable public response headers", () => {
  assert.deepEqual(publicApiRequestHeaders("req_123"), {
    "X-Rearvy-API-Version": PUBLIC_API_VERSION,
    "X-Request-Id": "req_123",
  });
});

