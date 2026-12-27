import { redactSensitiveMemoryText } from "./sensitive-memory";

/** Expiry applies only to disposable diagnostics, never balances or security receipts. */
export const DIAGNOSTIC_RETENTION_DAYS = {
  ai_provider_events: 14,
  ai_usage_events: 90,
  ai_activity: 90,
} as const;

export type DiagnosticCollection = keyof typeof DIAGNOSTIC_RETENTION_DAYS;

export function diagnosticExpiry(collection: DiagnosticCollection, now = new Date()): Date {
  return new Date(now.getTime() + DIAGNOSTIC_RETENTION_DAYS[collection] * 86_400_000);
}

/** Diagnostics need identifiers and counters, not duplicated routing trees or model content. */
export function compactDiagnosticPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  for (const key of ["user_id", "project_id", "chat_id", "task", "type", "provider_id", "provider_model", "cost_tier", "latency_ms", "retryable", "status_code", "source", "api_endpoint", "request_id", "api_key_id", "anonymous"]) {
    const value = payload[key];
    if (value === null || typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) record[key] = value;
  }
  if (typeof payload.reason === "string") record.reason = redactSensitiveMemoryText(payload.reason).slice(0, 500);
  if (payload.usage && typeof payload.usage === "object" && !Array.isArray(payload.usage)) {
    const usage: Record<string, number> = {};
    for (const key of ["inputTokens", "outputTokens", "totalTokens", "cachedInputTokens", "reasoningTokens"]) {
      const value = (payload.usage as Record<string, unknown>)[key];
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) usage[key] = value;
    }
    record.usage = usage;
  }
  return record;
}
