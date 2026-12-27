import { randomBytes } from "node:crypto";

import { isMissingFirestoreIndexError } from "@/lib/assistant-alerts-resilience";

/**
 * Turns an unexpected failure while answering a worker's message into one
 * honest sentence the owner can act on, plus a short reference that is also
 * written to the server log so an operator can find the exact error. Nothing
 * from the raw error (keys, console links, stack) is ever put in the message.
 */
export type AgentReplyFailureKind = "timeout" | "provider" | "index" | "unknown";

export type AgentReplyFailure = {
  kind: AgentReplyFailureKind;
  message: string;
  ref: string;
  /** Sanitized one-liner of what actually failed, for logs and non-production. */
  detail: string;
};

/** AI SDK errors wrap the real one (RetryError.lastError, cause, AggregateError.errors). */
function innermostErrors(error: unknown, depth = 0): unknown[] {
  if (!error || typeof error !== "object" || depth > 4) return [error];
  const record = error as { lastError?: unknown; cause?: unknown; errors?: unknown };
  const inner: unknown[] = [];
  if (record.lastError) inner.push(...innermostErrors(record.lastError, depth + 1));
  if (record.cause) inner.push(...innermostErrors(record.cause, depth + 1));
  if (Array.isArray(record.errors)) for (const item of record.errors) inner.push(...innermostErrors(item, depth + 1));
  return inner.length > 0 ? [error, ...inner] : [error];
}

function singleText(error: unknown): string {
  if (error instanceof Error) {
    const body = (error as { responseBody?: unknown }).responseBody;
    return `${error.name} ${error.message}${typeof body === "string" ? ` ${body.slice(0, 400)}` : ""}`;
  }
  return typeof error === "string" ? error : "";
}

function errorText(error: unknown): string {
  return innermostErrors(error).map(singleText).join(" | ");
}

function statusOf(error: unknown): number | null {
  for (const candidate of innermostErrors(error)) {
    if (!candidate || typeof candidate !== "object") continue;
    const record = candidate as { statusCode?: unknown; status?: unknown };
    const value = typeof record.statusCode === "number" ? record.statusCode : record.status;
    if (typeof value === "number") return value;
  }
  return null;
}

/** Keeps what failed and drops anything that looks like a secret, a link or a path. */
export function sanitizeErrorDetail(error: unknown): string {
  const innermost = innermostErrors(error).filter((item) => item instanceof Error).pop() ?? error;
  const raw = innermost instanceof Error ? `${innermost.name}: ${innermost.message}` : singleText(innermost);
  return raw
    .replace(/https?:\/\/\S+/gi, "[link]")
    .replace(/\b(?:sk|pk|rk|key|token|bearer)[-_ ]?[A-Za-z0-9._-]{12,}\b/gi, "[secret]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[secret]")
    .replace(/(?:[A-Za-z]:)?[\\/](?:[\w.-]+[\\/])+[\w.-]+/g, "[path]")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);
}

/** The detail is shown to the owner only outside production (or when asked for). */
function showDetail(): boolean {
  return process.env.NODE_ENV !== "production" || process.env.REARVY_SHOW_ERROR_DETAIL === "true";
}

export function newFailureRef(): string {
  return randomBytes(4).toString("hex");
}

export function classifyAgentReplyFailure(error: unknown, ref: string = newFailureRef()): AgentReplyFailure {
  const text = errorText(error);
  const status = statusOf(error);
  const detail = sanitizeErrorDetail(error);
  const withDetail = (message: string) =>
    showDetail() && detail ? `${message} Details: ${detail}` : message;

  if (/TimeoutError|AbortError|timed out|timeout/i.test(text)) {
    return {
      kind: "timeout",
      ref,
      detail,
      message: withDetail(`Rearvy took too long to answer, so it stopped. Your message was saved; try again in a moment. (ref ${ref})`),
    };
  }
  if (innermostErrors(error).some((item) => isMissingFirestoreIndexError(item))) {
    return {
      kind: "index",
      ref,
      detail,
      message: withDetail(`A database index Rearvy needs is still being set up. Try again in a few minutes. (ref ${ref})`),
    };
  }
  if (
    status === 401 || status === 402 || status === 403 || status === 429 ||
    (status !== null && status >= 500) ||
    /api key|quota|rate limit|too many requests|resource.*exhausted|overloaded|insufficient|credit|no model|provider/i.test(text)
  ) {
    return {
      kind: "provider",
      ref,
      detail,
      message: withDetail(`The AI service Rearvy uses is unavailable or out of quota right now. Check your AI provider settings, then retry. (ref ${ref})`),
    };
  }
  return {
    kind: "unknown",
    ref,
    detail,
    message: withDetail(`Your message was saved, but Rearvy could not reply. Retry shortly. (ref ${ref})`),
  };
}

/**
 * True when a failed call that carried tools is worth one more try with none.
 * A provider that rejects the tool list (too many tools, a schema it cannot
 * read: usually HTTP 400/413/422, or an error with no status) can still answer
 * in plain words. Timeouts, quota, auth and outages would fail again, so they
 * are not retried.
 */
export function shouldRetryWithoutTools(error: unknown): boolean {
  const failure = classifyAgentReplyFailure(error, "retry");
  if (failure.kind !== "unknown") return false;
  const status = statusOf(error);
  return status === null || status === 400 || status === 413 || status === 422;
}
