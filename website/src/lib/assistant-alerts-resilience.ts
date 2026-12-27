const FALLBACK_SCAN_MIN = 25;
const FALLBACK_SCAN_MULTIPLIER = 5;
const FALLBACK_SCAN_MAX = 100;

export const ASSISTANT_ALERTS_POLL_INTERVAL_MS = 45_000;
export const ASSISTANT_ALERTS_AUTOMATON_POLL_INTERVAL_MS = 60_000;
export const ASSISTANT_ALERTS_MAX_POLL_DELAY_MS = 30 * 60_000;
export const ASSISTANT_ALERTS_QUOTA_RETRY_AFTER_SECONDS = 5 * 60;

type FirestoreErrorRecord = {
  code?: unknown;
  details?: unknown;
  message?: unknown;
};

function toFirestoreErrorRecord(error: unknown): FirestoreErrorRecord | null {
  return error && typeof error === "object"
    ? (error as FirestoreErrorRecord)
    : null;
}

function getFirestoreErrorText(error: FirestoreErrorRecord) {
  return `${error.details ?? ""} ${error.message ?? ""}`.toLowerCase();
}

export function isMissingFirestoreIndexError(error: unknown) {
  const record = toFirestoreErrorRecord(error);
  if (!record) {
    return false;
  }

  const code = String(record.code ?? "").toUpperCase();
  return (
    (record.code === 9 || code === "FAILED_PRECONDITION") &&
    getFirestoreErrorText(record).includes("requires an index")
  );
}

export function isFirestoreQuotaError(error: unknown) {
  const record = toFirestoreErrorRecord(error);
  if (!record) {
    return false;
  }

  const code = String(record.code ?? "").toUpperCase();
  const text = getFirestoreErrorText(record);

  return (
    record.code === 8 ||
    code === "RESOURCE_EXHAUSTED" ||
    code === "RESOURCE-EXHAUSTED" ||
    text.includes("resource_exhausted") ||
    text.includes("quota exceeded")
  );
}

export function getAssistantAlertsFallbackScanLimit(requestedLimit: number) {
  if (!Number.isFinite(requestedLimit) || requestedLimit <= 0) {
    return FALLBACK_SCAN_MIN;
  }

  return Math.min(
    FALLBACK_SCAN_MAX,
    Math.max(
      FALLBACK_SCAN_MIN,
      Math.floor(requestedLimit) * FALLBACK_SCAN_MULTIPLIER
    )
  );
}

export function parseRetryAfterMs(
  retryAfter: string | null | undefined,
  now = Date.now()
) {
  const normalized = retryAfter?.trim();
  if (!normalized) {
    return null;
  }

  if (/^\d+(?:\.\d+)?$/.test(normalized)) {
    const seconds = Number(normalized);
    return Number.isFinite(seconds) ? Math.max(0, seconds * 1_000) : null;
  }

  const retryAt = Date.parse(normalized);
  if (!Number.isFinite(retryAt)) {
    return null;
  }

  return Math.max(0, retryAt - now);
}

export function getAssistantAlertsPollDelayMs(params: {
  baseDelayMs: number;
  consecutiveFailures: number;
  retryAfter?: string | null;
  now?: number;
}) {
  const baseDelayMs = Math.max(1_000, Math.floor(params.baseDelayMs));
  const consecutiveFailures = Math.max(
    0,
    Math.floor(params.consecutiveFailures)
  );

  if (consecutiveFailures === 0) {
    return baseDelayMs;
  }

  const exponentialDelayMs = Math.min(
    ASSISTANT_ALERTS_MAX_POLL_DELAY_MS,
    baseDelayMs * 2 ** Math.min(consecutiveFailures, 10)
  );
  const retryAfterMs = parseRetryAfterMs(
    params.retryAfter,
    params.now ?? Date.now()
  );

  return Math.min(
    ASSISTANT_ALERTS_MAX_POLL_DELAY_MS,
    Math.max(exponentialDelayMs, retryAfterMs ?? 0)
  );
}
