import type {
  WorkMission,
  WorkMissionBudget,
  WorkMissionSchedule,
  WorkMissionUsage,
} from "@/lib/firebase/schema";

/**
 * Continuous mode: a mission that keeps working until its owner stops it.
 *
 * Interval missions sleep on a fixed cadence and stop themselves on a handful
 * of bounded-work limits (cycle count, action count, wall-clock minutes, a
 * no-progress streak, a failure streak, a looping plan). Those limits suit a
 * task with an end. They are the wrong tool for a worker that is meant to keep
 * going, so a continuous mission handles each of them differently:
 *
 * - the cycle, action and runtime ceilings are not applied;
 * - a failure streak, a no-progress streak and a tripped loop guard make the
 *   worker back off and change its approach, never park itself;
 * - only the owner (pause, stop, cancel), an operator kill switch, an explicit
 *   deadline, and an explicit model or external-spend ceiling end it.
 *
 * The approval floor is untouched: write, publish and financial actions still
 * wait for the owner's exact approval, and destructive, credential and admin
 * actions are still never run. Continuous mode removes the reasons the worker
 * would stop thinking, not the reasons it must ask before it acts.
 */

/**
 * Pause between two steps that are both making progress: none. A worker that is
 * getting somewhere goes straight on to its next step; there is no timer to wait
 * out and nothing for the owner to wait on.
 */
export const CONTINUOUS_BASE_DELAY_MS = 0;

/** The first short breather after a step that failed or achieved nothing. */
export const CONTINUOUS_RETRY_DELAY_MS = 5_000;

/**
 * The longest a failing or stalled worker waits before it tries again. It is
 * short on purpose: a worker that is stuck should be trying something else
 * within a minute or two, not sitting idle for a quarter of an hour. It stays
 * under the scheduler chain's reach so a struggling worker is never dropped.
 */
export const CONTINUOUS_MAX_BACKOFF_MS = 90_000;

/** Backoff stops doubling after this many consecutive strikes. */
const MAX_BACKOFF_EXPONENT = 8;

/**
 * Whether a schedule re-wakes the mission without anyone asking. Everything but
 * `manual` carries a due time; this is the single predicate the claim, the
 * recovery path and the cycle-end transition all ask.
 */
export function wakesOnItsOwn(mode: WorkMissionSchedule["mode"]) {
  return mode !== "manual";
}

export function isContinuousMission(mission: Pick<WorkMission, "schedule">) {
  return mission.schedule.mode === "continuous";
}

/**
 * How long to wait before the next cycle.
 *
 * The delay is a pure function of the failure and no-progress counters the
 * mission already tracks, so it needs no extra stored state: a streak of
 * trouble doubles the wait up to the cap, and the first cycle that progresses
 * resets both counters and with them the delay.
 */
export function continuousDelayMs(state: {
  consecutiveFailures: number;
  noProgressCycles: number;
}) {
  const count = (value: number) =>
    Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  const strikes = Math.max(
    count(state.consecutiveFailures),
    count(state.noProgressCycles)
  );
  if (strikes === 0) return CONTINUOUS_BASE_DELAY_MS;
  const delay =
    CONTINUOUS_RETRY_DELAY_MS *
    2 ** (Math.min(strikes, MAX_BACKOFF_EXPONENT) - 1);
  return Math.min(delay, CONTINUOUS_MAX_BACKOFF_MS);
}

/**
 * The bounded-work ceilings a continuous mission ignores, and the one it keeps.
 *
 * A model-spend ceiling is something the owner chose and acknowledged when they
 * authorized the mission, so it still ends the run. A ceiling of zero means no
 * ceiling, exactly as it does for any other mission.
 */
export function modelBudgetReached(
  usage: Pick<WorkMissionUsage, "model_cost_cents">,
  budget: Pick<WorkMissionBudget, "model_cost_limit_cents">
) {
  return (
    budget.model_cost_limit_cents > 0 &&
    usage.model_cost_cents >= budget.model_cost_limit_cents
  );
}

export function boundedWorkBudgetReached(
  usage: WorkMissionUsage,
  budget: WorkMissionBudget
) {
  return (
    usage.cycles >= budget.max_cycles ||
    usage.actions >= budget.max_total_actions ||
    usage.runtime_minutes >= budget.max_runtime_minutes
  );
}

/**
 * Actions the mission may still take in total. A continuous mission has no
 * lifetime action count, so only its per-cycle limit bounds a cycle.
 */
export function remainingTotalActions(
  mission: Pick<WorkMission, "schedule" | "usage" | "budget">
) {
  if (isContinuousMission(mission)) return Number.POSITIVE_INFINITY;
  return Math.max(0, mission.budget.max_total_actions - mission.usage.actions);
}

/** Whether the mission has spent a ceiling that ends it, given its schedule. */
export function missionBudgetReached(
  mission: Pick<WorkMission, "schedule" | "usage" | "budget">
) {
  if (modelBudgetReached(mission.usage, mission.budget)) return true;
  if (isContinuousMission(mission)) return false;
  return boundedWorkBudgetReached(mission.usage, mission.budget);
}

export type ContinuousOutcomeFacts = {
  verifiedComplete: boolean;
  operatorHalt: string | null;
  budgetReached: boolean;
  deadlinePassed: boolean;
};

/**
 * What a continuous mission becomes when a cycle ends.
 *
 * Only an owner-visible reason ends the run: an operator halt, a finished
 * objective, a spent ceiling the owner set, or a passed deadline. Everything
 * else, including a denied action, a failed action, an expired lease, a loop
 * and a stalled streak, leaves the worker sleeping so it can plan a different
 * next step.
 */
export function continuousCycleStatus(
  facts: ContinuousOutcomeFacts
): "paused" | "completed" | "sleeping" {
  if (facts.operatorHalt) return "paused";
  if (facts.verifiedComplete) return "completed";
  if (facts.budgetReached || facts.deadlinePassed) return "paused";
  return "sleeping";
}

/** The next due time for a mission that keeps itself awake. */
export function continuousNextWakeAt(
  counters: { consecutiveFailures: number; noProgressCycles: number },
  now: string
) {
  return new Date(
    new Date(now).getTime() + continuousDelayMs(counters)
  ).toISOString();
}

/** Added to the planner's instructions for a mission that keeps itself awake. */
export const CONTINUOUS_PLANNER_GUIDANCE = `This mission keeps working on its own until its owner stops it, so there is no "done for now". Each cycle, decide the single most useful next step toward the objective yourself, using the history, evidence and tools you have. Do not wait to be told what to do.
If a thing is blocked, waiting on the owner's approval, or already tried, move to a different useful step rather than repeating it or stalling. When the objective is open-ended, look for the next opportunity, risk, or improvement and act on it.
Keep trying. A failed attempt is information, not a stopping point: work out why it failed and try a different approach rather than giving up or waiting to be rescued. When you have a solid reason to act, act, and do not hold back out of caution inside the tools and scope you have.
Keep every step inside the mission's tools, scope and approval rules: continuing is never a reason to guess a destination, widen access, or act without the owner's approval where it is required. Put any action that needs the owner's approval last in a cycle, so everything else still gets done while it waits.`;

/**
 * What the planner is told about how the last few cycles went. A worker that is
 * failing or stalled is asked to change approach, not to retry the same step;
 * this is the model-facing half of the backoff the scheduler applies.
 */
export function continuousPlannerNotes(
  mission: Pick<
    WorkMission,
    "schedule" | "consecutive_failures" | "no_progress_cycles" | "last_error"
  >
) {
  if (mission.schedule.mode !== "continuous") return null;
  const lines: string[] = [];
  if (mission.consecutive_failures > 0) {
    lines.push(
      `The last ${mission.consecutive_failures} cycle(s) ended in a failed action.`
    );
  }
  if (mission.no_progress_cycles > 0) {
    lines.push(
      `The last ${mission.no_progress_cycles} cycle(s) recorded no new progress.`
    );
  }
  if (lines.length === 0) return null;
  if (mission.last_error) {
    lines.push(`Most recent note: ${mission.last_error.slice(0, 300)}`);
  }
  lines.push(
    "Do not repeat the same step. Choose a different approach, a different tool, or a different next objective."
  );
  return lines.join(" ");
}
