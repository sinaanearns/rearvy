import { createHash } from "node:crypto";

import { FlowError } from "./types";

/**
 * JSON helpers. Flow data is arbitrary and user supplied, so it is stored as a
 * JSON string rather than as Firestore fields: that sidesteps Firestore's
 * restrictions on nested arrays, reserved keys and `undefined`.
 */

const BLOCKED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isBlockedKey(key: string) {
  return BLOCKED_KEYS.has(key);
}

/** Deep copy that keeps only JSON-representable data and drops dangerous keys. */
export function toJsonValue(value: unknown, depth = 0): unknown {
  if (depth > 40) throw new FlowError("limit", "Data is nested too deeply.");
  if (value === null || value === undefined) return null;
  switch (typeof value) {
    case "string":
    case "boolean":
      return value;
    case "number":
      return Number.isFinite(value) ? value : null;
    case "bigint":
      return value.toString();
    case "function":
    case "symbol":
      return null;
    default:
      break;
  }
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  if (Array.isArray(value)) return value.map((entry) => toJsonValue(entry, depth + 1));
  if (typeof (value as { toJSON?: unknown }).toJSON === "function") {
    return toJsonValue((value as { toJSON: () => unknown }).toJSON(), depth + 1);
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (isBlockedKey(key)) continue;
    out[key] = toJsonValue(entry, depth + 1);
  }
  return out;
}

export function byteLength(text: string) {
  return Buffer.byteLength(text, "utf8");
}

export function packJson(value: unknown, maxBytes: number, label = "Data"): string {
  const text = JSON.stringify(toJsonValue(value));
  if (byteLength(text) > maxBytes) {
    throw new FlowError(
      "limit",
      `${label} is larger than the ${Math.round(maxBytes / 1024)} KB limit.`
    );
  }
  return text;
}

export function unpackJson<T = unknown>(text: unknown, fallback: T): T {
  if (typeof text !== "string" || text === "") return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export function sizeOf(value: unknown): number {
  try {
    return byteLength(JSON.stringify(value) ?? "");
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

/** Order-independent digest of a JSON value, used to bind approvals to data. */
export function digestJson(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex").slice(0, 32);
}

export function stableStringify(value: unknown): string {
  const normalized = toJsonValue(value);
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === "object") {
      const record = node as Record<string, unknown>;
      return Object.fromEntries(
        Object.keys(record)
          .sort()
          .map((key) => [key, walk(record[key])])
      );
    }
    return node;
  };
  return JSON.stringify(walk(normalized));
}

// Whole key names (or clear suffixes) only, so ordinary data such as "sessions",
// "author" or a "tokens" metric stays readable.
const SENSITIVE_KEY =
  /^(pass(word|wd)?|secret|client[-_]?secret|token|(access|refresh|id|auth|bearer|api|session)[-_]?token|api[-_]?key|apikey|authorization|cookie|set-cookie|credentials?|private[-_]?key|signature|otp|bearer|x-api-key)$|[_-](secret|password|passwd|token|api[-_]?key|private[-_]?key)$/i;

/** Masks values whose key names suggest a credential. Used for previews and logs. */
export function redactSecrets(value: unknown, depth = 0): unknown {
  if (depth > 12) return "[truncated]";
  if (Array.isArray(value)) return value.slice(0, 50).map((entry) => redactSecrets(entry, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>).slice(0, 80)) {
      out[key] = SENSITIVE_KEY.test(key) ? "[redacted]" : redactSecrets(entry, depth + 1);
    }
    return out;
  }
  if (typeof value === "string" && value.length > 2_000) return `${value.slice(0, 2_000)}…`;
  return value;
}

/** A compact preview of items for run summaries and chat. */
export function previewItems(
  items: Array<{ json: Record<string, unknown> }>,
  limit = 3
): unknown[] {
  return items.slice(0, limit).map((item) => redactSecrets(item.json));
}

export function truncate(text: string, max: number) {
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`;
}
