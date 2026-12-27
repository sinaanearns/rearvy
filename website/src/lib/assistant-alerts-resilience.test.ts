import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  getAssistantAlertsFallbackScanLimit,
  getAssistantAlertsPollDelayMs,
  isFirestoreQuotaError,
  parseRetryAfterMs,
} from "@/lib/assistant-alerts-resilience";

test("Firestore quota exhaustion is classified from Admin SDK errors", () => {
  assert.equal(
    isFirestoreQuotaError({
      code: 8,
      message: "8 RESOURCE_EXHAUSTED: Quota exceeded.",
    }),
    true
  );
  assert.equal(
    isFirestoreQuotaError({ code: "RESOURCE_EXHAUSTED" }),
    true
  );
  assert.equal(
    isFirestoreQuotaError({
      code: "FAILED_PRECONDITION",
      message: "The query requires an index.",
    }),
    false
  );
});

test("assistant alert fallback scans are bounded independently of requested limit", () => {
  assert.equal(getAssistantAlertsFallbackScanLimit(1), 25);
  assert.equal(getAssistantAlertsFallbackScanLimit(10), 50);
  assert.equal(getAssistantAlertsFallbackScanLimit(100), 100);
  assert.equal(getAssistantAlertsFallbackScanLimit(Number.POSITIVE_INFINITY), 25);
});

test("assistant alert polling honors Retry-After and exponentially backs off", () => {
  assert.equal(
    getAssistantAlertsPollDelayMs({
      baseDelayMs: 45_000,
      consecutiveFailures: 0,
    }),
    45_000
  );
  assert.equal(
    getAssistantAlertsPollDelayMs({
      baseDelayMs: 45_000,
      consecutiveFailures: 1,
    }),
    90_000
  );
  assert.equal(
    getAssistantAlertsPollDelayMs({
      baseDelayMs: 45_000,
      consecutiveFailures: 1,
      retryAfter: "300",
    }),
    300_000
  );
  assert.equal(
    getAssistantAlertsPollDelayMs({
      baseDelayMs: 45_000,
      consecutiveFailures: 20,
    }),
    1_800_000
  );
});

test("Retry-After supports HTTP dates and rejects invalid values", () => {
  const now = Date.parse("2026-08-26T00:00:00.000Z");

  assert.equal(
    parseRetryAfterMs("Wed, 26 Aug 2026 00:05:00 GMT", now),
    300_000
  );
  assert.equal(parseRetryAfterMs("not-a-delay", now), null);
  assert.equal(parseRetryAfterMs(null, now), null);
});

test("assistant alert query indexes cover every supported filter shape", async () => {
  const repositoryRoot = path.resolve(process.cwd(), "..");
  const raw = await readFile(
    path.join(repositoryRoot, "firestore.indexes.json"),
    "utf8"
  );
  const config = JSON.parse(raw) as {
    indexes?: Array<{
      collectionGroup?: string;
      fields?: Array<{ fieldPath?: string; order?: string }>;
    }>;
  };
  const signatures = new Set(
    (config.indexes ?? []).map(
      (index) =>
        `${index.collectionGroup}:${(index.fields ?? [])
          .map((field) => `${field.fieldPath}:${field.order}`)
          .join(",")}`
    )
  );

  for (const signature of [
    "assistant_alerts:user_id:ASCENDING,created_at:DESCENDING",
    "assistant_alerts:user_id:ASCENDING,is_read:ASCENDING,created_at:DESCENDING",
    "assistant_alerts:user_id:ASCENDING,source:ASCENDING,created_at:DESCENDING",
    "assistant_alerts:user_id:ASCENDING,is_read:ASCENDING,source:ASCENDING,created_at:DESCENDING",
  ]) {
    assert.equal(signatures.has(signature), true, `Missing index ${signature}`);
  }
});
