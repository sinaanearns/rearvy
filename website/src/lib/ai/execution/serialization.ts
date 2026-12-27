import type { ExecutionResult } from "./brain";
import type { ResearchSourceRecord } from "./research-ledger";
import type { ResearchClaimRecord } from "./research-claims";

export type ExecutionRunOutput = {
  ok: boolean;
  execution: {
    executionId: string | null;
    executionKind: "connector" | "native";
    status: string;
    goal: string;
    intent: ExecutionResult["intent"];
    plan: ExecutionResult["plan"];
    steps: ExecutionResult["steps"];
    summary: string;
    confidence: number;
    needsApproval: boolean;
    resumeAvailable: boolean;
    researchSources: ResearchSourceRecord[];
    researchClaims: ResearchClaimRecord[];
    assumptions: string[];
    capabilitiesUsed: string[];
    connectorIdsUsed: string[];
    error: string | null;
  };
};

/**
 * Converts a brain result into the stable payload consumed by the chat
 * execution card and the executionRun tool. Keeping this normalization in one
 * place prevents a waiting or failed run from being presented as successful.
 */
export function serializeExecutionResult(
  result: ExecutionResult
): ExecutionRunOutput {
  const hasFailedStep = result.steps.some(
    (step) => step.status === "failed" || step.status === "blocked"
  );
  const lifecycleStatus = result.workflowStatus ?? result.status;
  const isPendingStatus = [
    "planning",
    "executing",
    "waiting",
    "retrying",
  ].includes(lifecycleStatus ?? "");
  const isFailureStatus = ["failed", "partially_completed", "canceled"].includes(
    lifecycleStatus ?? ""
  );
  const hasUnfinishedStep = result.steps.some((step) =>
    [
      "pending",
      "running",
      "awaiting_approval",
      "awaiting_connection",
      "awaiting_input",
    ].includes(step.status)
  );
  const isWaiting =
    result.needsApproval ||
    isPendingStatus ||
    hasUnfinishedStep;
  const isIncomplete = Boolean(
    isWaiting || isFailureStatus || result.error || hasFailedStep
  );
  const status =
    lifecycleStatus === "completed" && hasUnfinishedStep
      ? "executing"
      : lifecycleStatus ?? (isWaiting ? "waiting" : "completed");

  return {
    ok: !isIncomplete,
    execution: {
      executionId: result.executionId ?? null,
      executionKind: result.workflowStatus ? "connector" : "native",
      status,
      goal: result.understood,
      intent: result.intent,
      plan: result.plan,
      steps: result.steps,
      summary: buildExecutionResultText(result),
      confidence: result.confidence,
      needsApproval: result.needsApproval,
      resumeAvailable: result.resumeAvailable === true,
      researchSources: result.researchSources ?? [],
      researchClaims: result.researchClaims ?? [],
      assumptions: result.assumptions ?? [],
      capabilitiesUsed: result.capabilitiesUsed ?? [],
      connectorIdsUsed: result.connectorIdsUsed ?? [],
      error: result.error ?? null,
    },
  };
}

export function buildExecutionResultText(result: ExecutionResult): string {
  if (result.needsApproval) {
    return `I prepared a ${result.plan?.steps.length ?? result.steps.length}-step plan. Review the plan below and approve it when you're ready.`;
  }

  if (result.status === "canceled") {
    return result.summary || "The execution was canceled.";
  }

  if (result.error || result.status === "failed") {
    return result.summary || "I couldn't complete the requested execution.";
  }

  return result.summary || "The execution finished without a summary.";
}
