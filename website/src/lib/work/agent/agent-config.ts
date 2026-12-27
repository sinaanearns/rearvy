/**
 * Published allowance and platform ceiling for the sponsored agent beta.
 *
 * Every number a user or operator can be told lives here so the enforcement
 * code, the usage endpoint, and the public copy cannot drift apart.
 */

export type AgentUsageKind =
  | "background_run"
  | "browser_seconds"
  | "coding_seconds";

export const AGENT_USAGE_KINDS: readonly AgentUsageKind[] = [
  "background_run",
  "browser_seconds",
  "coding_seconds",
];

export type AgentAllowance = {
  /** Background AI runs (task cycles and plan generations) per UTC month. */
  backgroundRuns: number;
  /** Cloud-browser time per UTC month, in seconds. */
  browserSeconds: number;
  /** Cloud-coding time per UTC month, in seconds. */
  codingSeconds: number;
  /** Schedules that may be active at once. Not a monthly counter. */
  activeSchedules: number;
};

/** Launch defaults per user per UTC month. */
export const AGENT_BETA_ALLOWANCE: Readonly<AgentAllowance> = Object.freeze({
  backgroundRuns: 30,
  browserSeconds: 15 * 60,
  codingSeconds: 10 * 60,
  activeSchedules: 5,
});

/** One running task at a time under the sponsored beta. */
export const AGENT_BETA_CONCURRENT_TASKS = 1;
/** Paying accounts keep the pre-existing two-slot concurrency. */
export const AGENT_PAID_CONCURRENT_TASKS = 2;
/** Bounds unfinished tasks per agent so a draft loop cannot grow unbounded. */
export const AGENT_MAX_OPEN_TASKS = 25;

/**
 * The shared sponsored ceiling per UTC month. The environment may lower it for
 * a pilot, never raise it: raising Rearvy's spend is a code change, not a
 * configuration slip.
 */
export const AGENT_PLATFORM_MONTHLY_CEILING_CENTS = 10_000;

export type AgentUnitCosts = {
  /** Cents reserved for one background run before its real cost is known. */
  backgroundRunCents: number;
  /** Cents per browser minute. */
  browserMinuteCents: number;
  /** Cents per coding minute. */
  codingMinuteCents: number;
};

/**
 * Conservative worst-case unit prices used until the internal cost pilot
 * replaces them with measured figures. A run reserves the worst case, so an
 * optimistic guess here would overspend, while a pessimistic one only invites
 * fewer people.
 */
export const DEFAULT_AGENT_UNIT_COSTS: Readonly<AgentUnitCosts> = Object.freeze(
  {
    backgroundRunCents: 20,
    browserMinuteCents: 2,
    codingMinuteCents: 3,
  }
);

export type AgentPlatformConfig = {
  ceilingCents: number;
  unitCosts: AgentUnitCosts;
};

type Env = Record<string, string | undefined>;

function readNonNegativeInteger(value: string | undefined) {
  if (value === undefined || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Reads operator overrides. An unreadable value falls back to the conservative
 * default rather than to zero, so a typo can never make sponsored work free.
 */
export function getAgentPlatformConfig(env: Env = process.env): AgentPlatformConfig {
  const ceilingOverride = readNonNegativeInteger(
    env.AGENT_PLATFORM_MONTHLY_CEILING_CENTS
  );
  const runCost = readNonNegativeInteger(env.AGENT_RUN_COST_CENTS);
  const browserCost = readNonNegativeInteger(env.AGENT_BROWSER_MINUTE_COST_CENTS);
  const codingCost = readNonNegativeInteger(env.AGENT_CODING_MINUTE_COST_CENTS);

  return {
    ceilingCents: Math.min(
      ceilingOverride ?? AGENT_PLATFORM_MONTHLY_CEILING_CENTS,
      AGENT_PLATFORM_MONTHLY_CEILING_CENTS
    ),
    unitCosts: {
      backgroundRunCents:
        runCost && runCost > 0 ? runCost : DEFAULT_AGENT_UNIT_COSTS.backgroundRunCents,
      browserMinuteCents:
        browserCost && browserCost > 0
          ? browserCost
          : DEFAULT_AGENT_UNIT_COSTS.browserMinuteCents,
      codingMinuteCents:
        codingCost && codingCost > 0
          ? codingCost
          : DEFAULT_AGENT_UNIT_COSTS.codingMinuteCents,
    },
  };
}

export function allowanceForKind(
  allowance: AgentAllowance,
  kind: AgentUsageKind
) {
  switch (kind) {
    case "background_run":
      return allowance.backgroundRuns;
    case "browser_seconds":
      return allowance.browserSeconds;
    case "coding_seconds":
      return allowance.codingSeconds;
  }
}

/** Whole cents, rounded up, that `units` of `kind` may cost the platform. */
export function estimateAgentUsageCents(
  kind: AgentUsageKind,
  units: number,
  costs: AgentUnitCosts
) {
  if (!Number.isSafeInteger(units) || units < 0) {
    throw new RangeError("Usage units must be a non-negative integer.");
  }
  switch (kind) {
    case "background_run":
      return units * costs.backgroundRunCents;
    case "browser_seconds":
      return Math.ceil((units * costs.browserMinuteCents) / 60);
    case "coding_seconds":
      return Math.ceil((units * costs.codingMinuteCents) / 60);
  }
}

/** Worst-case platform cost of one user consuming their whole allowance. */
export function worstCaseUserCostCents(
  allowance: AgentAllowance = AGENT_BETA_ALLOWANCE,
  costs: AgentUnitCosts = getAgentPlatformConfig().unitCosts
) {
  return (
    estimateAgentUsageCents("background_run", allowance.backgroundRuns, costs) +
    estimateAgentUsageCents("browser_seconds", allowance.browserSeconds, costs) +
    estimateAgentUsageCents("coding_seconds", allowance.codingSeconds, costs)
  );
}

/**
 * How many invitees the ceiling covers if every one of them used their whole
 * allowance. The internal cost pilot replaces the unit prices behind this with
 * measured ones before the beta opens.
 */
export function maxSafeInviteCount(
  config: AgentPlatformConfig = getAgentPlatformConfig(),
  allowance: AgentAllowance = AGENT_BETA_ALLOWANCE
) {
  const perUser = worstCaseUserCostCents(allowance, config.unitCosts);
  return perUser > 0 ? Math.floor(config.ceilingCents / perUser) : 0;
}

/** `YYYY-MM` for the UTC month containing `now`. */
export function utcMonthKey(now: Date | string = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(date.getTime())) {
    throw new RangeError("Usage timestamp is invalid.");
  }
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** First instant of the next UTC month: when a monthly allowance resets. */
export function nextUtcMonthStart(now: Date | string = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(date.getTime())) {
    throw new RangeError("Usage timestamp is invalid.");
  }
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)
  ).toISOString();
}
