import { createHash } from "node:crypto";

/**
 * Loop and idle detection for autonomous missions.
 *
 * The guard runs before the next planning call, not after it, so a mission that
 * has stopped making progress costs nothing further. Every check is a pure
 * function of recorded cycle history: a model cannot talk its way past a guard
 * by asserting that this time will be different.
 */
export type MissionLoopSignal = {
  cycleId: string;
  /** Digest of the ordered action set the cycle actually attempted. */
  planDigest: string;
  actionDigests: string[];
  failed: boolean;
  /** Digest of the normalized error text, if the cycle failed. */
  errorDigest: string | null;
  progressed: boolean;
};

export type MissionLoopLimits = {
  maxRepeatedPlans: number;
  maxRepeatedErrors: number;
  maxNoProgressCycles: number;
};

export const DEFAULT_MISSION_LOOP_LIMITS: MissionLoopLimits = {
  maxRepeatedPlans: 2,
  maxRepeatedErrors: 2,
  maxNoProgressCycles: 3,
};

export type MissionLoopVerdictKind =
  | "repeated_plan"
  | "alternating_plan"
  | "repeated_action"
  | "repeated_error"
  | "no_progress";

export type MissionLoopRecommendation = "continue" | "replan" | "sleep" | "pause";

export type MissionLoopVerdict = {
  tripped: boolean;
  kind: MissionLoopVerdictKind | null;
  reason: string | null;
  recommendation: MissionLoopRecommendation;
};

const CONTINUE: MissionLoopVerdict = Object.freeze({
  tripped: false,
  kind: null,
  reason: null,
  recommendation: "continue",
});

/** Stable digest over an ordered list, used for plan and action comparison. */
export function digestMissionLoopParts(parts: string[]) {
  return createHash("sha256")
    .update(JSON.stringify(parts.map((part) => String(part))), "utf8")
    .digest("hex");
}

/**
 * Errors are compared by shape, not by exact text: timestamps, ids, and numbers
 * differ between attempts of the same broken action.
 */
export function digestMissionError(message: string) {
  const normalized = message
    .toLowerCase()
    .replace(/[0-9a-f]{8,}/g, "#")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

function trailingRepeats<T>(values: T[], equals: (a: T, b: T) => boolean) {
  if (values.length === 0) return 0;
  const last = values[values.length - 1];
  let count = 1;
  for (let index = values.length - 2; index >= 0; index -= 1) {
    if (!equals(values[index], last)) break;
    count += 1;
  }
  return count;
}

/**
 * Detects an A,B,A,B cycle: two plans that alternate make no progress together
 * even though neither repeats consecutively.
 */
function alternates(history: MissionLoopSignal[]) {
  if (history.length < 4) return false;
  const recent = history.slice(-4).map((entry) => entry.planDigest);
  return (
    recent[0] === recent[2] &&
    recent[1] === recent[3] &&
    recent[0] !== recent[1]
  );
}

export function evaluateMissionLoopGuard(
  history: MissionLoopSignal[],
  limits: MissionLoopLimits = DEFAULT_MISSION_LOOP_LIMITS
): MissionLoopVerdict {
  if (history.length === 0) return CONTINUE;

  const repeatedPlans = trailingRepeats(
    history,
    (left, right) => left.planDigest === right.planDigest
  );
  if (repeatedPlans > limits.maxRepeatedPlans) {
    return {
      tripped: true,
      kind: "repeated_plan",
      reason: `The last ${repeatedPlans} cycles attempted an identical plan.`,
      recommendation: "replan",
    };
  }

  const failures = history.filter((entry) => entry.failed && entry.errorDigest);
  if (failures.length > 0) {
    const repeatedErrors = trailingRepeats(
      failures,
      (left, right) => left.errorDigest === right.errorDigest
    );
    const lastCycleFailed = history[history.length - 1].failed;
    if (lastCycleFailed && repeatedErrors > limits.maxRepeatedErrors) {
      return {
        tripped: true,
        kind: "repeated_error",
        reason: `The same error was returned ${repeatedErrors} times in a row.`,
        recommendation: "pause",
      };
    }
  }

  if (alternates(history)) {
    return {
      tripped: true,
      kind: "alternating_plan",
      reason: "The mission is alternating between two plans without progressing.",
      recommendation: "replan",
    };
  }

  const lastActions = history[history.length - 1].actionDigests;
  if (lastActions.length > 1) {
    const unique = new Set(lastActions);
    if (unique.size === 1) {
      return {
        tripped: true,
        kind: "repeated_action",
        reason:
          "A single cycle planned the same action more than once with identical parameters.",
        recommendation: "replan",
      };
    }
  }

  const noProgress = trailingRepeats(
    history,
    (left, right) => !left.progressed && !right.progressed
  );
  const lastProgressed = history[history.length - 1].progressed;
  if (!lastProgressed && noProgress >= limits.maxNoProgressCycles) {
    return {
      tripped: true,
      kind: "no_progress",
      reason: `No new progress was recorded across ${noProgress} consecutive cycles.`,
      recommendation: "pause",
    };
  }

  return CONTINUE;
}

/**
 * Builds a loop signal from what a cycle actually did. Callers pass receipts,
 * never model claims, so the guard's history reflects executed work.
 */
export function buildMissionLoopSignal(input: {
  cycleId: string;
  actionDigests: string[];
  failed: boolean;
  errorMessage?: string | null;
  progressed: boolean;
}): MissionLoopSignal {
  return {
    cycleId: input.cycleId,
    planDigest: digestMissionLoopParts(input.actionDigests),
    actionDigests: [...input.actionDigests],
    failed: input.failed === true,
    errorDigest:
      input.failed && typeof input.errorMessage === "string" && input.errorMessage.trim()
        ? digestMissionError(input.errorMessage)
        : null,
    progressed: input.progressed === true,
  };
}
