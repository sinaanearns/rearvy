import test from "node:test";
import assert from "node:assert/strict";
import { compactDiagnosticPayload, diagnosticExpiry, DIAGNOSTIC_RETENTION_DAYS } from "./storage-policy";

test("diagnostics retain useful counters while excluding prompts, responses and routing duplication", () => {
  const result = compactDiagnosticPayload({ user_id: "owner", provider_id: "groq", prompt: "private", response: "private", route: { system: "private" }, reason: "password: hunter2", usage: { inputTokens: 10, outputTokens: 4, totalTokens: 14, transcript: "private", reasoningTokens: -1 } });
  assert.deepEqual(result, { user_id: "owner", provider_id: "groq", reason: "password: [REDACTED_SECRET]", usage: { inputTokens: 10, outputTokens: 4, totalTokens: 14 } });
});

test("only temporary diagnostic collections have expiry, with Firestore-compatible dates", () => {
  assert.deepEqual(Object.keys(DIAGNOSTIC_RETENTION_DAYS).sort(), ["ai_activity", "ai_provider_events", "ai_usage_events"]);
  const now = new Date("2026-10-04T00:00:00Z");
  assert.equal(diagnosticExpiry("ai_provider_events", now).toISOString(), "2026-10-18T00:00:00.000Z");
  assert.equal(now.toISOString(), "2026-10-04T00:00:00.000Z");
});
