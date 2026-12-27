import assert from "node:assert/strict";
import test from "node:test";
import {
  CHAT_RATE_LIMIT_MAX,
  CHAT_RATE_LIMIT_WINDOW_MS,
  MemoryChatRateLimiter,
} from "./rate-limit.ts";

test("chat memory limiter blocks after the configured window capacity", () => {
  const limiter = new MemoryChatRateLimiter();
  const now = 1_000;

  for (let index = 0; index < CHAT_RATE_LIMIT_MAX; index += 1) {
    assert.equal(limiter.consume("user-1", now).allowed, true);
  }

  const blocked = limiter.consume("user-1", now);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfterSeconds > 0);
});

test("chat memory limiter isolates users and resets after the window", () => {
  const limiter = new MemoryChatRateLimiter();

  for (let index = 0; index < CHAT_RATE_LIMIT_MAX; index += 1) {
    limiter.consume("user-a", 2_000);
  }

  assert.equal(limiter.consume("user-a", 2_000).allowed, false);
  assert.equal(limiter.consume("user-b", 2_000).allowed, true);
  assert.equal(
    limiter.consume("user-a", 2_000 + CHAT_RATE_LIMIT_WINDOW_MS).allowed,
    true
  );
});
