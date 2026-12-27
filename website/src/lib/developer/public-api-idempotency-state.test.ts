import assert from "node:assert/strict";
import test from "node:test";

import { PublicApiIdempotencyConflictError } from "./public-api-errors";
import {
  requirePublicApiIdempotencyKey,
  resolvePublicApiIdempotencyState,
} from "./public-api-idempotency-state";

test("requires a bounded visible idempotency key", () => {
  assert.equal(
    requirePublicApiIdempotencyKey(new Headers({ "Idempotency-Key": "request-123" })),
    "request-123"
  );
  assert.throws(() => requirePublicApiIdempotencyKey(new Headers()));
  assert.throws(() =>
    requirePublicApiIdempotencyKey(new Headers({ "Idempotency-Key": "short" }))
  );
});

test("replays a completed request only when the request hash matches", () => {
  assert.deepEqual(
    resolvePublicApiIdempotencyState(
      {
        request_hash: "hash-1",
        status: "succeeded",
        response_status: 201,
        response_body: { id: "automation-1" },
        expires_at_ms: 10_000,
      },
      "hash-1",
      1_000
    ),
    { action: "replay", status: 201, body: { id: "automation-1" } }
  );
  assert.throws(
    () =>
      resolvePublicApiIdempotencyState(
        { request_hash: "different", status: "succeeded", expires_at_ms: 10_000 },
        "hash-1",
        1_000
      ),
    PublicApiIdempotencyConflictError
  );
});

test("active leases conflict while expired records can be claimed", () => {
  assert.throws(
    () =>
      resolvePublicApiIdempotencyState(
        {
          request_hash: "hash-1",
          status: "in_progress",
          lease_expires_at_ms: 5_000,
          expires_at_ms: 10_000,
        },
        "hash-1",
        1_000
      ),
    PublicApiIdempotencyConflictError
  );
  assert.deepEqual(
    resolvePublicApiIdempotencyState(
      { request_hash: "hash-1", status: "in_progress", expires_at_ms: 500 },
      "hash-1",
      1_000
    ),
    { action: "claim" }
  );
});
