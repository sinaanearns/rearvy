import assert from "node:assert/strict";
import test from "node:test";

import { fitToolResult } from "./public-api-tools";

test("tool results pass through until the request's allowance is spent", () => {
  const budget = { remaining: 100 };
  const small = { ok: true, value: "x".repeat(20) };
  assert.deepEqual(fitToolResult(small, budget), small);
  assert.ok(budget.remaining < 100 && budget.remaining > 50);
});

test("an oversized result is shortened and marked, and later results get nothing", () => {
  const budget = { remaining: 1_000 };
  // e.g. readGoogleDriveFile returning a 256 KiB document
  const huge = { ok: true, content: "d".repeat(262_144) };
  const fitted = fitToolResult(huge, budget) as { truncated: boolean; partial: string };
  assert.equal(fitted.truncated, true);
  assert.ok(Buffer.byteLength(fitted.partial, "utf8") <= 1_000);
  assert.equal(budget.remaining, 0);

  const next = fitToolResult({ ok: true, content: "more" }, budget) as { truncated: boolean; partial: string };
  assert.equal(next.truncated, true);
  assert.equal(next.partial, "");
});
