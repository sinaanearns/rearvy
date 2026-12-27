import assert from "node:assert/strict";
import test from "node:test";

import {
  MemoryPublicApiRateLimiter,
  PUBLIC_API_RATE_LIMITS,
  type PublicApiRateLimitPolicy,
} from "./public-api-rate-limit.ts";

test("the in-memory limiter blocks requests after the configured window capacity", () => {
  const limiter = new MemoryPublicApiRateLimiter();
  const policy: PublicApiRateLimitPolicy = {
    minute: 2,
    day: 10,
  };

  assert.equal(limiter.consume("key-1", policy, 1_000).success, true);
  const second = limiter.consume("key-1", policy, 1_001);
  assert.equal(second.success, true);
  assert.equal(second.remaining, 0);

  const blocked = limiter.consume("key-1", policy, 1_002);
  assert.equal(blocked.success, false);
  assert.equal(blocked.retryAfterSeconds, 60);
});

test("rate-limit windows reset and keys remain isolated", () => {
  const limiter = new MemoryPublicApiRateLimiter();
  const policy: PublicApiRateLimitPolicy = { minute: 1, day: 2 };

  assert.equal(limiter.consume("key-a", policy, 0).success, true);
  assert.equal(limiter.consume("key-a", policy, 10).success, false);
  assert.equal(limiter.consume("key-b", policy, 10).success, true);
  assert.equal(limiter.consume("key-a", policy, 60_001).success, true);
  assert.equal(limiter.consume("key-a", policy, 120_001).success, false);
});

test("write and inference traffic are more tightly bounded than metadata reads", () => {
  assert.ok(PUBLIC_API_RATE_LIMITS.write.minute < PUBLIC_API_RATE_LIMITS.read.minute);
  assert.ok(PUBLIC_API_RATE_LIMITS.inference.day < PUBLIC_API_RATE_LIMITS.read.day);
});
