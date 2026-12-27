import type {
  WorkMission,
  WorkMissionMetricVerification,
  WorkMissionSuccessMetric,
} from "@/lib/firebase/schema";
import type { WorkMissionActionReceipt } from "./mission-runtime-contracts";

/**
 * Deterministic resource accounting and evidence-based outcome evaluation.
 *
 * Two rules drive this module:
 *
 *  1. Every budget dimension is accounted separately. A mission with model
 *     budget left but no action budget left must stop, so a single "budget"
 *     number is never enough.
 *  2. Activity, estimated value, and verified value are different things. A
 *     tool that ran is activity. A model that says it earned money is an
 *     estimate. Only a receipt whose verification source matches the metric's
 *     declared method can move a verified value.
 */
export type MissionBudgetDimension =
  | "cycles"
  | "actions"
  | "model_cost_cents"
  | "runtime_minutes"
  | "external_spend_cents"
  | "connector_calls";

export type MissionBudgetAccount = {
  dimension: MissionBudgetDimension;
  used: number;
  limit: number;
  remaining: number;
  exhausted: boolean;
  /** True when a limit of zero means "never permitted" rather than "unlimited". */
  prohibited: boolean;
};

export type MissionPendingUsage = {
  cycles?: number;
  actions?: number;
  modelCostCents?: number;
  runtimeMinutes?: number;
  externalSpendCents?: number;
  connectorCalls?: number;
};

export type MissionBudgetVerdict = {
  accounts: MissionBudgetAccount[];
  blocked: boolean;
  blockedDimension: MissionBudgetDimension | null;
  reason: string | null;
};

/**
 * Connector call ceilings are derived from the action budget rather than stored
 * separately: a mission may never make more connector calls than it has actions.
 */
function connectorCallLimit(mission: Pick<WorkMission, "budget">) {
  return mission.budget.max_total_actions;
}

function account(
  dimension: MissionBudgetDimension,
  used: number,
  limit: number,
  options: { zeroMeansProhibited?: boolean } = {}
): MissionBudgetAccount {
  const prohibited = options.zeroMeansProhibited === true && limit <= 0;
  const unlimited = !options.zeroMeansProhibited && limit <= 0;
  const remaining = unlimited ? Number.POSITIVE_INFINITY : Math.max(0, limit - used);
  return {
    dimension,
    used,
    limit,
    remaining,
    exhausted: prohibited ? used > 0 : !unlimited && used >= limit,
    prohibited,
  };
}

/**
 * Accounts current usage plus whatever this cycle is about to consume. Called
 * before execution so a mission never overspends and then reports it.
 */
export function accountMissionBudget(
  mission: Pick<WorkMission, "budget" | "usage"> & {
    schedule?: Pick<WorkMission["schedule"], "mode">;
  },
  pending: MissionPendingUsage = {},
  observed: {
    connectorCalls?: number;
    /**
     * Dimensions enforced elsewhere in the lifecycle. The cycle budget, for
     * example, is a claim-time gate: by the time actions run, this cycle has
     * already been counted, so re-checking it here would block its own work.
     */
    ignoreDimensions?: MissionBudgetDimension[];
  } = {}
): MissionBudgetVerdict {
  const usage = mission.usage;
  // A continuous mission has no lifetime cycle, action or runtime ceiling: it
  // runs until its owner stops it. A limit of 0 reads as "unlimited" here, the
  // same as the model ceiling does. Spend ceilings are unaffected.
  const continuous = mission.schedule?.mode === "continuous";
  const accounts: MissionBudgetAccount[] = [
    account(
      "cycles",
      usage.cycles + (pending.cycles ?? 0),
      continuous ? 0 : mission.budget.max_cycles
    ),
    account(
      "actions",
      usage.actions + (pending.actions ?? 0),
      continuous ? 0 : mission.budget.max_total_actions
    ),
    account(
      "model_cost_cents",
      usage.model_cost_cents + (pending.modelCostCents ?? 0),
      mission.budget.model_cost_limit_cents
    ),
    account(
      "runtime_minutes",
      usage.runtime_minutes + (pending.runtimeMinutes ?? 0),
      continuous ? 0 : mission.budget.max_runtime_minutes
    ),
    account(
      "external_spend_cents",
      usage.external_spend_cents + (pending.externalSpendCents ?? 0),
      mission.budget.external_spend_limit_cents,
      { zeroMeansProhibited: true }
    ),
    account(
      "connector_calls",
      (observed.connectorCalls ?? 0) + (pending.connectorCalls ?? 0),
      connectorCallLimit(mission)
    ),
  ];

  const ignored = new Set(observed.ignoreDimensions ?? []);
  const blocked =
    accounts.find((entry) => entry.exhausted && !ignored.has(entry.dimension)) ??
    null;
  return {
    accounts,
    blocked: Boolean(blocked),
    blockedDimension: blocked?.dimension ?? null,
    reason: blocked
      ? blocked.prohibited
        ? `The mission has no authorized ${blocked.dimension.replace(/_/g, " ")} budget.`
        : `The mission ${blocked.dimension.replace(/_/g, " ")} budget is exhausted (${blocked.used}/${blocked.limit}).`
      : null,
  };
}

/**
 * Evidence a receipt actually produced. `verification` records how the outcome
 * was established, and only matching methods can move a verified value.
 */
export type MissionOutcomeEvidence = {
  receiptId: string;
  metricId: string;
  verification: WorkMissionMetricVerification;
  value: number;
};

export type MissionActivitySummary = {
  actionsAttempted: number;
  actionsSucceeded: number;
  actionsFailed: number;
  actionsDenied: number;
  evidenceItems: number;
  connectorCalls: number;
};

export type MissionEvaluation = {
  activity: MissionActivitySummary;
  metrics: WorkMissionSuccessMetric[];
  progressed: boolean;
  verifiedComplete: boolean;
  rejectedEvidence: Array<{ receiptId: string; reason: string }>;
};

function summarizeActivity(
  receipts: WorkMissionActionReceipt[]
): MissionActivitySummary {
  return {
    actionsAttempted: receipts.length,
    actionsSucceeded: receipts.filter((entry) => entry.status === "succeeded").length,
    actionsFailed: receipts.filter((entry) => entry.status === "failed").length,
    actionsDenied: receipts.filter((entry) => entry.status === "denied").length,
    evidenceItems: new Set(
      receipts.flatMap((entry) => entry.evidence.map((item) => item.url))
    ).size,
    connectorCalls: receipts.filter((entry) => Boolean(entry.mcp_server_id)).length,
  };
}

/**
 * Evaluates one cycle's receipts against the mission's success metrics.
 *
 * Estimated value grows with successful activity; verified value grows only
 * from evidence whose verification method matches what the metric declared, and
 * whose receipt actually succeeded. Forged, duplicated, or mismatched evidence
 * is rejected with a reason rather than silently dropped.
 */
export function evaluateMissionOutcome(input: {
  mission: Pick<WorkMission, "objective_mode" | "success_metrics">;
  receipts: WorkMissionActionReceipt[];
  evidence?: MissionOutcomeEvidence[];
}): MissionEvaluation {
  const activity = summarizeActivity(input.receipts);
  const succeededReceiptIds = new Set(
    input.receipts
      .filter((entry) => entry.status === "succeeded")
      .map((entry) => entry.id)
  );
  const rejectedEvidence: Array<{ receiptId: string; reason: string }> = [];
  const acceptedByMetric = new Map<string, number>();
  const seen = new Set<string>();

  for (const entry of input.evidence ?? []) {
    const metric = input.mission.success_metrics.find(
      (candidate) => candidate.id === entry.metricId
    );
    if (!metric) {
      rejectedEvidence.push({
        receiptId: entry.receiptId,
        reason: "Evidence names a metric that is not part of the mission contract.",
      });
      continue;
    }
    if (!succeededReceiptIds.has(entry.receiptId)) {
      rejectedEvidence.push({
        receiptId: entry.receiptId,
        reason: "Evidence has no succeeded action receipt behind it.",
      });
      continue;
    }
    if (entry.verification !== metric.verification) {
      rejectedEvidence.push({
        receiptId: entry.receiptId,
        reason: `Evidence was verified by '${entry.verification}' but the metric requires '${metric.verification}'.`,
      });
      continue;
    }
    if (!Number.isFinite(entry.value) || entry.value <= 0) {
      rejectedEvidence.push({
        receiptId: entry.receiptId,
        reason: "Evidence carries no positive measured value.",
      });
      continue;
    }
    const dedupeKey = `${entry.receiptId}:${entry.metricId}`;
    if (seen.has(dedupeKey)) {
      rejectedEvidence.push({
        receiptId: entry.receiptId,
        reason: "Evidence was already counted for this metric.",
      });
      continue;
    }
    seen.add(dedupeKey);
    acceptedByMetric.set(
      entry.metricId,
      (acceptedByMetric.get(entry.metricId) ?? 0) + entry.value
    );
  }

  let progressed = false;
  const metrics = input.mission.success_metrics.map((metric, index) => {
    const verifiedGain = acceptedByMetric.get(metric.id) ?? 0;
    const verifiedValue = Math.min(
      metric.target,
      metric.verified_value + verifiedGain
    );
    // Only the first metric absorbs generic activity as an estimate; a mission
    // with several metrics must attribute progress through evidence. The
    // estimate tracks whichever is larger — work completed or evidence found —
    // and stays clearly separate from the verified value.
    //
    // Revenue metrics are exempt. They are denominated in money, and "three
    // tool calls succeeded" is not three dollars earned. Letting activity seed
    // the estimate there would manufacture a revenue figure out of effort,
    // which is the one number a money mission must never invent.
    const estimatedFloor =
      index === 0 && input.mission.objective_mode !== "revenue"
        ? Math.min(
            metric.target,
            Math.max(activity.actionsSucceeded, activity.evidenceItems)
          )
        : 0;
    const estimatedValue = Math.max(
      metric.estimated_value,
      estimatedFloor,
      verifiedValue
    );
    if (
      verifiedValue > metric.verified_value ||
      estimatedValue > metric.estimated_value
    ) {
      progressed = true;
    }
    return { ...metric, estimated_value: estimatedValue, verified_value: verifiedValue };
  });

  if (
    input.mission.success_metrics.length === 0 &&
    (activity.actionsSucceeded > 0 || activity.evidenceItems > 0)
  ) {
    progressed = true;
  }

  const verifiedComplete =
    (input.mission.objective_mode === "measurable" ||
      input.mission.objective_mode === "revenue") &&
    metrics.length > 0 &&
    metrics.every((metric) => metric.verified_value >= metric.target);

  return { activity, metrics, progressed, verifiedComplete, rejectedEvidence };
}
