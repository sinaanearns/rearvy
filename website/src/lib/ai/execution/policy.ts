import { getToolRisk, toolRequiresApproval } from "../tool-risk";
import type { OrchestratorPlan, OrchestratorStep } from "../planner/types";

export const EXECUTION_APPROVAL_MODES = [
  "auto",
  "require_all",
  "safe_only",
] as const;

export type ExecutionApprovalMode = (typeof EXECUTION_APPROVAL_MODES)[number];
export type ExecutionSensitivity = "safe" | "moderate" | "high";

export const DEFAULT_EXECUTION_APPROVAL_MODE: ExecutionApprovalMode = "auto";
export const DEFAULT_EXECUTION_MAX_STEPS = 10;
export const MAX_EXECUTION_STEPS = 12;

const HIGH_IMPACT_TOOL_NAMES = new Set([
  "runBrowserTask",
  "controlBrowserSession",
  "runTerminalCommand",
  "writeFile",
  "appendFile",
  "executeWorkflow",
  "createCalendarEvent",
  "updateCalendarEvent",
  "uploadCloudFile",
  "createGoogleDriveFile",
  "createNotionPage",
  "updateNotionPage",
  "sendSlackMessage",
  "scheduleMonitor",
  "saveMemory",
]);

const ALWAYS_APPROVAL_STEP_TYPES = new Set<OrchestratorStep["type"]>([
  "browser_task",
  "email_draft",
  "document_generate",
  "media_generate",
  "desktop_workflow",
  "terminal_command",
  "user_approval",
]);

const SAFE_PLAN_STEP_TYPES = new Set<OrchestratorStep["type"]>([
  "web_research",
  "memory_recall",
  "data_analysis",
  "llm_reasoning",
]);

export function normalizeExecutionApprovalMode(
  value: unknown
): ExecutionApprovalMode {
  return typeof value === "string" &&
    (EXECUTION_APPROVAL_MODES as readonly string[]).includes(value)
    ? (value as ExecutionApprovalMode)
    : DEFAULT_EXECUTION_APPROVAL_MODE;
}

export function normalizeExecutionMaxSteps(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_EXECUTION_MAX_STEPS;
  }

  return Math.min(Math.max(Math.trunc(value), 1), MAX_EXECUTION_STEPS);
}

export type ApprovalDecision = {
  required: boolean;
  reason?: string;
};

/**
 * Decides whether a direct tool call must stop before its execute function is
 * reached. This is deliberately independent of model output: a fallback
 * router or a misclassified request must not turn a write-capable tool into a
 * fire-and-forget action.
 */
export function requiresApprovalForSingleTool(params: {
  toolName: string;
  sensitivity: ExecutionSensitivity;
  approvalMode: ExecutionApprovalMode;
}): ApprovalDecision {
  if (params.approvalMode === "require_all") {
    return { required: true, reason: "require_all mode is enabled" };
  }

  if (params.sensitivity === "high") {
    return { required: true, reason: "the request was classified as high risk" };
  }

  if (
    HIGH_IMPACT_TOOL_NAMES.has(params.toolName) ||
    (getToolRisk(params.toolName) !== null && toolRequiresApproval(params.toolName))
  ) {
    return {
      required: true,
      reason: `the ${params.toolName} capability can change external or local state`,
    };
  }

  if (params.approvalMode === "safe_only" && params.sensitivity !== "safe") {
    return {
      required: true,
      reason: "safe_only mode permits safe requests only",
    };
  }

  return { required: false };
}

export function requiresApprovalForPlanStep(
  step: OrchestratorStep,
  approvalMode: ExecutionApprovalMode
): ApprovalDecision {
  if (approvalMode === "require_all") {
    return { required: true, reason: "require_all mode is enabled" };
  }

  if (step.requiresApproval || ALWAYS_APPROVAL_STEP_TYPES.has(step.type)) {
    return {
      required: true,
      reason: `the ${step.type} step requires explicit review`,
    };
  }

  if (approvalMode === "safe_only" && !SAFE_PLAN_STEP_TYPES.has(step.type)) {
    return {
      required: true,
      reason: `safe_only mode does not permit ${step.type} steps automatically`,
    };
  }

  return { required: false };
}

/**
 * Validates dependencies before any plan step is executed. The model schema
 * validates shape, while this check validates the graph's runtime meaning.
 */
export function validateExecutionPlan(plan: OrchestratorPlan): string[] {
  const errors: string[] = [];
  const stepIds = new Set<string>();

  for (const step of plan.steps) {
    if (stepIds.has(step.id)) {
      errors.push(`Step ID '${step.id}' is duplicated.`);
    }
    stepIds.add(step.id);
  }

  for (const step of plan.steps) {
    for (const dependencyId of step.dependencies) {
      if (dependencyId === step.id) {
        errors.push(`Step '${step.id}' cannot depend on itself.`);
      } else if (!stepIds.has(dependencyId)) {
        errors.push(`Step '${step.id}' depends on missing step '${dependencyId}'.`);
      }
    }
  }

  const stepById = new Map(plan.steps.map((step) => [step.id, step]));
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const visit = (stepId: string): boolean => {
    if (visiting.has(stepId)) return true;
    if (visited.has(stepId)) return false;

    visiting.add(stepId);
    const step = stepById.get(stepId);
    for (const dependencyId of step?.dependencies ?? []) {
      if (stepById.has(dependencyId) && visit(dependencyId)) {
        return true;
      }
    }
    visiting.delete(stepId);
    visited.add(stepId);
    return false;
  };

  for (const step of plan.steps) {
    if (visit(step.id)) {
      errors.push("Plan dependencies contain a cycle.");
      break;
    }
  }

  return errors;
}

export type LimitedExecutionPlan = {
  plan: OrchestratorPlan;
  truncated: boolean;
  removedStepIds: string[];
};

/**
 * Applies the caller's step budget without leaving dangling dependencies.
 * Steps are kept in planner order; any later step that depends on an omitted
 * step is omitted as well, so the executor never runs an unsafe partial chain.
 */
export function limitExecutionPlan(
  plan: OrchestratorPlan,
  maxSteps: number
): LimitedExecutionPlan {
  const boundedMaxSteps = normalizeExecutionMaxSteps(maxSteps);
  if (plan.steps.length <= boundedMaxSteps) {
    return { plan, truncated: false, removedStepIds: [] };
  }

  let retained = plan.steps.slice(0, boundedMaxSteps);
  let changed = true;

  while (changed) {
    changed = false;
    const retainedIds = new Set(retained.map((step) => step.id));
    const next = retained.filter((step) =>
      step.dependencies.every((dependencyId) => retainedIds.has(dependencyId))
    );
    if (next.length !== retained.length) changed = true;
    retained = next;
  }

  // A valid generated plan normally starts with a root step. Keep a root if a
  // malformed ordering would otherwise leave the capped plan empty.
  if (retained.length === 0) {
    const root = plan.steps.find((step) => step.dependencies.length === 0);
    retained = root ? [root] : plan.steps.slice(0, 1);
  }

  const retainedIds = new Set(retained.map((step) => step.id));
  const removedStepIds = plan.steps
    .filter((step) => !retainedIds.has(step.id))
    .map((step) => step.id);
  const capNote = `Execution was capped at ${boundedMaxSteps} steps; ${removedStepIds.length} dependent step${removedStepIds.length === 1 ? "" : "s"} were omitted.`;

  return {
    truncated: true,
    removedStepIds,
    plan: {
      ...plan,
      steps: retained,
      assumptions: [...plan.assumptions.slice(0, 9), capNote],
      summary: `${plan.summary} ${capNote}`.slice(0, 300),
    },
  };
}
