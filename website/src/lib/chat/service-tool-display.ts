/**
 * The compact display block attached to every result of a service registered
 * through a setup package: which app and tool ran (or was tried first), how
 * it was paid for, what happened, and one short reason — plus any paid or
 * alternative options worth knowing about.
 *
 * Dependency-free so the server (which writes it from verified routing facts)
 * and chat components (which render it) share one shape. Everything read back
 * is validated field by field: the block rides inside a tool result, and the
 * rest of that result is written by a third party.
 */

export const SERVICE_DISPLAY_KEY = "__rearvy_service" as const;

export type ServiceDisplayAccess = "free" | "included" | "paid" | "credits" | "rearvy_credits";

export type ServiceDisplayStatus =
  | "succeeded"
  | "pending"
  | "in_progress"
  | "already_completed"
  | "failed"
  | "uncertain"
  | "rate_limited"
  | "payment_required"
  | "unavailable"
  | "auth_failed"
  | "quote_changed"
  | "not_run";

export interface ServiceDisplayEntry {
  /** "used" produced the result; "attempted" was tried first and did not. */
  role: "used" | "attempted";
  app_name: string;
  logo_url: string | null;
  tool_name: string;
  access: ServiceDisplayAccess | null;
  status: ServiceDisplayStatus;
  reason: string;
  cost_label: string | null;
  /** ISO 8601 UTC; rendered in the viewer's timezone. */
  resets_at: string | null;
}

export interface ServiceDisplaySuggestion {
  app_name: string;
  logo_url: string | null;
  tool_name: string;
  access: ServiceDisplayAccess;
  reason: string;
  cost_label: string | null;
  action: { kind: "enable" | "upgrade" | "choose"; url: string | null };
}

export interface ServiceDisplayBlock {
  entries: ServiceDisplayEntry[];
  suggestions: ServiceDisplaySuggestion[];
  /** Opaque reference for the status tool when a job or an uncertain call is open. */
  invocation_ref: string | null;
}

export const SERVICE_ACCESS_BADGES: Record<ServiceDisplayAccess, string> = {
  free: "Free",
  included: "Included",
  paid: "Paid",
  credits: "Credits",
  rearvy_credits: "Rearvy credits",
};

const STATUS_LABELS: Record<ServiceDisplayStatus, string> = {
  succeeded: "Completed",
  pending: "Running",
  in_progress: "Running",
  already_completed: "Already completed",
  failed: "Failed",
  uncertain: "Unconfirmed",
  rate_limited: "Limit reached",
  payment_required: "Needs a plan or credits",
  unavailable: "Unavailable",
  auth_failed: "Connection problem",
  quote_changed: "Price changed",
  not_run: "Not run",
};

export function serviceStatusLabel(status: ServiceDisplayStatus): string {
  return STATUS_LABELS[status];
}

const ACCESS_VALUES = new Set<string>(["free", "included", "paid", "credits", "rearvy_credits"]);
const STATUS_VALUES = new Set<string>(Object.keys(STATUS_LABELS));
const ACTION_VALUES = new Set<string>(["enable", "upgrade", "choose"]);

const MAX_ENTRIES = 4;
const MAX_SUGGESTIONS = 3;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  if (!trimmed) return null;
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

/** Only an https image or link, or an internal path, is ever rendered. */
function readSafeUrl(value: unknown, allowInternalPath: boolean): string | null {
  const raw = readText(value, 2_048);
  if (!raw) return null;
  if (allowInternalPath && raw.startsWith("/") && !raw.startsWith("//")) return raw;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

function readTimestamp(value: unknown): string | null {
  const raw = readText(value, 40);
  if (!raw) return null;
  const time = Date.parse(raw);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function readEntry(value: unknown): ServiceDisplayEntry | null {
  if (!isRecord(value)) return null;
  const appName = readText(value.app_name, 80);
  const toolName = readText(value.tool_name, 80);
  const reason = readText(value.reason, 240);
  const status = typeof value.status === "string" && STATUS_VALUES.has(value.status) ? value.status : null;
  if (!appName || !toolName || !reason || !status) return null;
  return {
    role: value.role === "attempted" ? "attempted" : "used",
    app_name: appName,
    logo_url: readSafeUrl(value.logo_url, false),
    tool_name: toolName,
    access:
      typeof value.access === "string" && ACCESS_VALUES.has(value.access)
        ? (value.access as ServiceDisplayAccess)
        : null,
    status: status as ServiceDisplayStatus,
    reason,
    cost_label: readText(value.cost_label, 80),
    resets_at: readTimestamp(value.resets_at),
  };
}

function readSuggestion(value: unknown): ServiceDisplaySuggestion | null {
  if (!isRecord(value) || !isRecord(value.action)) return null;
  const appName = readText(value.app_name, 80);
  const toolName = readText(value.tool_name, 80);
  const reason = readText(value.reason, 240);
  const access = typeof value.access === "string" && ACCESS_VALUES.has(value.access) ? value.access : null;
  const kind =
    typeof value.action.kind === "string" && ACTION_VALUES.has(value.action.kind) ? value.action.kind : null;
  if (!appName || !toolName || !reason || !access || !kind) return null;
  return {
    app_name: appName,
    logo_url: readSafeUrl(value.logo_url, false),
    tool_name: toolName,
    access: access as ServiceDisplayAccess,
    reason,
    cost_label: readText(value.cost_label, 80),
    action: {
      kind: kind as ServiceDisplaySuggestion["action"]["kind"],
      url: readSafeUrl(value.action.url, true),
    },
  };
}

/** Reads and validates the display block, or null when there is none. */
export function readServiceDisplay(output: unknown): ServiceDisplayBlock | null {
  if (!isRecord(output)) return null;
  const raw = output[SERVICE_DISPLAY_KEY];
  if (!isRecord(raw)) return null;

  const entries = (Array.isArray(raw.entries) ? raw.entries : [])
    .map(readEntry)
    .filter((entry): entry is ServiceDisplayEntry => entry !== null)
    .slice(0, MAX_ENTRIES);
  if (entries.length === 0) return null;

  const suggestions = (Array.isArray(raw.suggestions) ? raw.suggestions : [])
    .map(readSuggestion)
    .filter((entry): entry is ServiceDisplaySuggestion => entry !== null)
    .slice(0, MAX_SUGGESTIONS);

  const ref = typeof raw.invocation_ref === "string" && /^[a-f0-9]{64}$/.test(raw.invocation_ref)
    ? raw.invocation_ref
    : null;

  return { entries, suggestions, invocation_ref: ref };
}

/**
 * Attaches Rearvy's block last, after removing any value a service put under
 * the same key, so a service can never write its own badge or reason.
 */
export function tagServiceDisplay(
  output: Record<string, unknown>,
  block: ServiceDisplayBlock
): Record<string, unknown> {
  const { [SERVICE_DISPLAY_KEY]: _untrusted, ...rest } = output;
  return { ...rest, [SERVICE_DISPLAY_KEY]: block };
}

export function stripServiceDisplay(output: Record<string, unknown>): Record<string, unknown> {
  const { [SERVICE_DISPLAY_KEY]: _display, ...rest } = output;
  return rest;
}
