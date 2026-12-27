import assert from "node:assert/strict";
import test from "node:test";

import { classifyAgentReplyFailure } from "./agent-reply-failure";

test("a timeout, a provider problem and a missing index each say what happened", () => {
  const timeout = new Error("The operation was aborted due to timeout");
  timeout.name = "TimeoutError";
  assert.equal(classifyAgentReplyFailure(timeout, "abc").kind, "timeout");
  assert.equal(classifyAgentReplyFailure(Object.assign(new Error("Unauthorized"), { statusCode: 401 }), "abc").kind, "provider");
  assert.equal(classifyAgentReplyFailure(new Error("429 rate limit exceeded"), "abc").kind, "provider");
  assert.equal(
    classifyAgentReplyFailure(Object.assign(new Error("9 FAILED_PRECONDITION: The query requires an index. You can create it here: https://console.firebase.google.com/x"), { code: 9 }), "abc").kind,
    "index"
  );
});

test("anything else is the generic message, and in production no raw detail reaches the owner", () => {
  const env = process.env as Record<string, string | undefined>;
  const before = { node: env.NODE_ENV, flag: env.REARVY_SHOW_ERROR_DETAIL };
  try {
    delete env.REARVY_SHOW_ERROR_DETAIL;
    env.NODE_ENV = "production";
    const failure = classifyAgentReplyFailure(new Error("secret sk-123 at /srv/app/x.ts"), "ref1");
    assert.equal(failure.kind, "unknown");
    assert.match(failure.message, /\(ref ref1\)/);
    assert.doesNotMatch(failure.message, /sk-123|\/srv/);
    assert.match(classifyAgentReplyFailure("weird", "r").message, /could not reply/);
  } finally {
    if (before.node === undefined) delete env.NODE_ENV; else env.NODE_ENV = before.node;
    if (before.flag === undefined) delete env.REARVY_SHOW_ERROR_DETAIL; else env.REARVY_SHOW_ERROR_DETAIL = before.flag;
  }
});

test("every message carries its reference so it can be found in the log", () => {
  for (const error of [new Error("x"), new Error("timeout"), Object.assign(new Error("x"), { status: 503 })]) {
    assert.match(classifyAgentReplyFailure(error, "zz9").message, /\(ref zz9\)/);
  }
});

test("a wrapped AI error is classified by the real error inside it", () => {
  const inner = Object.assign(new Error("Too Many Requests"), { statusCode: 429 });
  const wrapped = Object.assign(new Error("Failed after 3 attempts. Last error: Too Many Requests"), { name: "RetryError", lastError: inner });
  assert.equal(classifyAgentReplyFailure(wrapped, "r").kind, "provider");
});

test("the detail names what failed but never a secret, link or path", () => {
  const failure = classifyAgentReplyFailure(
    new Error("Invalid schema for tool at https://api.example.com/v1?key=abc in C:\\app\\x.ts with sk-abcdefghijklmnop1234"),
    "r"
  );
  assert.match(failure.detail, /Invalid schema/);
  assert.doesNotMatch(failure.detail, /example\.com|C:\\|sk-abcdef/);
});

test("production shows only the reference; development also shows the detail", () => {
  const env = process.env as Record<string, string | undefined>;
  const before = { node: env.NODE_ENV, flag: env.REARVY_SHOW_ERROR_DETAIL };
  try {
    delete env.REARVY_SHOW_ERROR_DETAIL;
    env.NODE_ENV = "production";
    assert.doesNotMatch(classifyAgentReplyFailure(new Error("schema broke"), "r").message, /Details:/);
    env.NODE_ENV = "development";
    assert.match(classifyAgentReplyFailure(new Error("schema broke"), "r").message, /Details: Error: schema broke/);
  } finally {
    if (before.node === undefined) delete env.NODE_ENV; else env.NODE_ENV = before.node;
    if (before.flag === undefined) delete env.REARVY_SHOW_ERROR_DETAIL; else env.REARVY_SHOW_ERROR_DETAIL = before.flag;
  }
});

test("only a rejected tool list is retried without tools", async () => {
  const { shouldRetryWithoutTools } = await import("./agent-reply-failure");
  assert.equal(shouldRetryWithoutTools(Object.assign(new Error("Invalid schema for function"), { statusCode: 400 })), true);
  assert.equal(shouldRetryWithoutTools(new Error("weird failure")), true);
  assert.equal(shouldRetryWithoutTools(Object.assign(new Error("slow"), { name: "TimeoutError" })), false);
  assert.equal(shouldRetryWithoutTools(Object.assign(new Error("nope"), { statusCode: 429 })), false);
  assert.equal(shouldRetryWithoutTools(Object.assign(new Error("bad key"), { statusCode: 401 })), false);
});
