/**
 * Spending caps for a business and its assistants.
 *
 * The platform admin sets a per-business ceiling. The owner sets a monthly money
 * cap and optional per-resource limits, for the business and for each
 * assistant. A cap is never above its parent: an assistant cannot spend past
 * the business cap, and the business cannot spend past the ceiling. A business
 * with no cap of its own is held to the ceiling, so nothing is ever unlimited.
 */

export const CAP_RESOURCES = ["model_usd", "phone_minutes", "sms_count", "outbound_calls"] as const;
export type CapResource = (typeof CAP_RESOURCES)[number];

/** `outbound_calls` is counted per day; everything else per month. */
export const DAILY_RESOURCES: ReadonlySet<CapResource> = new Set(["outbound_calls"]);

export const WARN_FRACTION = 0.8;

export class CapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CapError";
  }
}

export interface CapSet {
  /** Monthly money limit in USD, covering model, call and message spend. Null = inherit from the parent. */
  monthlyUsd: number | null;
  /** Optional limits per resource. Absent = no separate limit beyond the money cap. */
  resources: Partial<Record<CapResource, number>>;
}

export interface Usage {
  /** USD spent this month. */
  usd: number;
  /** Units used: monthly for most resources, today for daily ones. */
  resources: Partial<Record<CapResource, number>>;
}

export interface SpendRequest {
  usd: number;
  resources?: Partial<Record<CapResource, number>>;
}

export type CapDecision =
  | { allowed: true; level: "ok" | "warn"; warnings: string[] }
  | { allowed: false; level: "blocked"; blockedBy: string };

function money(value: number): string {
  return `$${value.toFixed(2)}`;
}

function assertNonNegativeFinite(value: unknown, label: string, max = 1_000_000_000): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) {
    throw new CapError(`${label} must be a number from 0 to ${max.toLocaleString("en-US")}.`);
  }
  return Math.round(value * 100) / 100;
}

/** Validates and normalizes an owner-submitted cap set against the platform ceiling. */
export function parseCapSet(input: unknown, options: { ceilingUsd: number; parentUsd?: number | null }): CapSet {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new CapError("Caps must be an object.");
  }
  const raw = input as { monthlyUsd?: unknown; resources?: unknown };

  let monthlyUsd: number | null = null;
  if (raw.monthlyUsd !== null && raw.monthlyUsd !== undefined) {
    monthlyUsd = assertNonNegativeFinite(raw.monthlyUsd, "The monthly cap", 1_000_000);
    if (monthlyUsd > options.ceilingUsd) {
      throw new CapError(`The monthly cap cannot be above your platform ceiling of ${money(options.ceilingUsd)}.`);
    }
    if (options.parentUsd !== undefined && options.parentUsd !== null && monthlyUsd > options.parentUsd) {
      throw new CapError(`An assistant's cap cannot be above the business cap of ${money(options.parentUsd)}.`);
    }
  }

  const resources: Partial<Record<CapResource, number>> = {};
  if (raw.resources !== undefined && raw.resources !== null) {
    if (typeof raw.resources !== "object" || Array.isArray(raw.resources)) {
      throw new CapError("Resource limits must be an object.");
    }
    for (const [key, value] of Object.entries(raw.resources as Record<string, unknown>)) {
      if (!(CAP_RESOURCES as readonly string[]).includes(key)) throw new CapError(`Unknown resource "${key}".`);
      if (value === null || value === undefined) continue;
      resources[key as CapResource] = assertNonNegativeFinite(value, `The ${key} limit`);
    }
  }
  return { monthlyUsd, resources };
}

/** The money cap actually in force: the owner's cap, bounded by the ceiling. */
export function effectiveBusinessUsd(business: CapSet, ceilingUsd: number): number {
  return Math.min(business.monthlyUsd ?? ceilingUsd, ceilingUsd);
}

/** An assistant's money cap, bounded by the business's effective cap. */
export function effectiveAssistantUsd(assistant: CapSet | null, businessUsd: number): number {
  return Math.min(assistant?.monthlyUsd ?? businessUsd, businessUsd);
}

interface Scope {
  label: string;
  usdCap: number;
  resourceCaps: Partial<Record<CapResource, number>>;
  usage: Usage;
}

/**
 * Decides whether a spend may go ahead. The first scope that would be pushed
 * past 100% blocks it; scopes that would land at 80% or more only warn. Callers
 * pass the usage recorded so far, then record the spend if it was allowed.
 */
export function evaluateSpend(input: {
  request: SpendRequest;
  ceilingUsd: number;
  business: { caps: CapSet; usage: Usage };
  assistant?: { caps: CapSet | null; usage: Usage } | null;
}): CapDecision {
  const { request } = input;
  const businessUsd = effectiveBusinessUsd(input.business.caps, input.ceilingUsd);

  const scopes: Scope[] = [
    {
      label: "business",
      usdCap: businessUsd,
      resourceCaps: input.business.caps.resources,
      usage: input.business.usage,
    },
  ];
  if (input.assistant) {
    scopes.push({
      label: "assistant",
      usdCap: effectiveAssistantUsd(input.assistant.caps, businessUsd),
      resourceCaps: input.assistant.caps?.resources ?? {},
      usage: input.assistant.usage,
    });
  }

  const warnings: string[] = [];
  for (const scope of scopes) {
    const nextUsd = scope.usage.usd + request.usd;
    if (nextUsd > scope.usdCap) {
      return {
        allowed: false,
        level: "blocked",
        blockedBy: `The ${scope.label} monthly cap of ${money(scope.usdCap)} has been reached.`,
      };
    }
    if (scope.usdCap > 0 && nextUsd >= scope.usdCap * WARN_FRACTION) {
      warnings.push(`The ${scope.label} is at ${Math.round((nextUsd / scope.usdCap) * 100)}% of its ${money(scope.usdCap)} monthly cap.`);
    }

    for (const [key, amount] of Object.entries(request.resources ?? {}) as [CapResource, number][]) {
      const cap = scope.resourceCaps[key];
      if (cap === undefined) continue;
      const next = (scope.usage.resources[key] ?? 0) + amount;
      const window = DAILY_RESOURCES.has(key) ? "daily" : "monthly";
      if (next > cap) {
        return { allowed: false, level: "blocked", blockedBy: `The ${scope.label} ${window} ${key} limit of ${cap} has been reached.` };
      }
      if (cap > 0 && next >= cap * WARN_FRACTION) {
        warnings.push(`The ${scope.label} is at ${Math.round((next / cap) * 100)}% of its ${window} ${key} limit.`);
      }
    }
  }

  return { allowed: true, level: warnings.length > 0 ? "warn" : "ok", warnings };
}

/** Month key (UTC) usage is bucketed under, e.g. "2026-10". */
export function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Day key (UTC) for daily resources, e.g. "2026-10-13". */
export function dayKey(date: Date): string {
  return `${monthKey(date)}-${String(date.getUTCDate()).padStart(2, "0")}`;
}
