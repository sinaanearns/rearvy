import { generateObject, generateText } from "ai";
import { createToolRegistry } from "@/lib/ai/tools";
import { resolveModelForChat, buildNoModelConfiguredMessage } from "@/lib/ai/model-router";
import { buildSystemPrompt, loadSystemPromptContext } from "@/lib/ai/system-prompt";
import { adminDb } from "@/lib/firebase/admin";
import type { WorkflowExecution } from "@/lib/firebase/schema";
import {
  OrchestratorPlan,
  OrchestratorStep,
  DEFAULT_CONFIDENCE_GATE,
} from "@/lib/ai/planner/types";
import { OrchestratorModelPlanSchema, planFromModelOutput } from "@/lib/ai/planner/schemas";
import {
  NativeExecutionLeaseLostError,
  taskStore,
} from "@/lib/ai/planner/task-store";
import type { OrchestratorTask } from "@/lib/ai/planner/types";
import {
  isNativeLeaseLive,
  NATIVE_EXECUTION_HEARTBEAT_MS,
} from "@/lib/ai/planner/native-execution-state";
import { parseExecutionIntent } from "./router";
import type { ExecutionIntent } from "./router";
import { createServerLogger } from "@/lib/server-logger";
import { inferRequiredCapabilities } from "@/lib/ai/capability-router";
import { selectSingleStepTool, toolDeclaresApproval } from "./single-tool-routing";
import {
  limitExecutionPlan,
  normalizeExecutionApprovalMode,
  normalizeExecutionMaxSteps,
  requiresApprovalForPlanStep,
  requiresApprovalForSingleTool,
  validateExecutionPlan,
  type ExecutionApprovalMode,
} from "./policy";
import { buildReasoningPrompt } from "./step-context";
import {
  buildResearchSourceRecords,
  type ResearchSourceRecord,
} from "./research-ledger";
import {
  buildResearchEvidenceContext,
  normalizeResearchSynthesis,
  ResearchSynthesisSchema,
  type ResearchClaimRecord,
} from "./research-claims";

const log = createServerLogger("Execution:Brain");

export interface ExecutionContext {
  /** Request-local observer. Never persisted or supplied to tools. */
  onProgress?: (taskId: string, event: { plan: OrchestratorPlan } | { step: ExecutionStepResult }) => void;
  userId: string;
  projectId?: string | null;
  chatId?: string | null;
  isDesktopApp?: boolean;
  allowedMcpServerIds?: string[] | null;
  allowedTools?: string[] | null;
  idempotencyKey?: string | null;
  approvalMode?: ExecutionApprovalMode;
  maxSteps?: number;
}

export interface ExecutionStepResult {
  id: string;
  name: string;
  capability?: string;
  connectorName?: string;
  operationName?: string;
  status:
    | "pending"
    | "running"
    | "succeeded"
    | "failed"
    | "skipped"
    | "blocked"
    | "awaiting_approval"
    | "awaiting_connection"
    | "awaiting_input";
  result?: unknown;
  error?: string;
}

export interface ExecutionResult {
  executionId?: string;
  workflowStatus?: WorkflowExecution["status"];
  /** Lifecycle status for native executions; connector runs use workflowStatus. */
  status?: WorkflowExecution["status"];
  /** True when an expired native worker can be safely recovered or reviewed. */
  resumeAvailable?: boolean;
  understood: string;
  plan: OrchestratorPlan | null;
  steps: ExecutionStepResult[];
  summary: string;
  confidence: number;
  needsApproval: boolean;
  assumptions?: string[];
  capabilitiesUsed?: string[];
  connectorIdsUsed?: string[];
  researchSources?: ResearchSourceRecord[];
  researchClaims?: ResearchClaimRecord[];
  intent: ExecutionIntent;
  error?: string;
}

function buildPlanGoal(originalGoal: string, intent: ExecutionIntent): string {
  if (intent.category === "chat") {
    return originalGoal;
  }
  return `[${intent.category}] ${intent.action}`;
}

export async function executeGoal(goal: string, ctx: ExecutionContext): Promise<ExecutionResult> {
  log.info("Executing goal via Unified Execution Brain", { userId: ctx.userId, goal: goal.slice(0, 80) });

  const approvalMode = normalizeExecutionApprovalMode(ctx.approvalMode);
  const maxSteps = normalizeExecutionMaxSteps(ctx.maxSteps);

  const intent = await parseExecutionIntent(goal, {
    userId: ctx.userId,
    isDesktopApp: ctx.isDesktopApp,
  });

  if (intent.category === "chat") {
    return {
      understood: goal,
      plan: null,
      steps: [],
      summary: "Handled as conversational response.",
      confidence: intent.confidence,
      needsApproval: false,
      intent,
    };
  }

  // Evolve multi-step business goals to use MultiMcpOrchestrator
  if (shouldUseMcpOrchestration(goal, intent, ctx)) {
    try {
      const { MultiMcpOrchestrator } = await import("@/lib/ai/mcp/orchestrator");
      const orchestration = await MultiMcpOrchestrator.orchestrateGoal({
        userId: ctx.userId,
        prompt: goal,
        isDesktopApp: ctx.isDesktopApp,
        allowedMcpServerIds: ctx.allowedMcpServerIds,
        approvalMode,
        maxSteps,
      });

      return {
        executionId: orchestration.executionId,
        workflowStatus: orchestration.status,
        understood: goal,
        plan: null,
        steps: orchestration.steps.map((s) => ({
          id: s.id,
          name: s.name,
          capability: s.capability,
          connectorName: s.connector_name ?? s.mcp_server_name,
          operationName: s.operation_name,
          status: s.status,
          result: s.output,
          error: s.error,
        })),
        summary: orchestration.summary,
        confidence: orchestration.confidenceScore,
        needsApproval: orchestration.needsApproval,
        assumptions: orchestration.assumptions,
        capabilitiesUsed: orchestration.capabilitiesUsed,
        connectorIdsUsed: orchestration.mcpServersUsed,
        intent,
      };
    } catch (orchError) {
      log.warn("MultiMcpOrchestrator fallback to standard planner:", orchError);
    }
  }

  const inferredCapabilities = inferRequiredCapabilities(goal, 2);
  const requiresCapabilitySequence = inferredCapabilities.length > 1;

  if (intent.requiresMultiStep || intent.sensitivity !== "safe" || requiresCapabilitySequence) {
    return await executeWithPlan(goal, intent, ctx, approvalMode, maxSteps);
  }

  return await executeSingleTool(goal, intent, ctx, approvalMode);
}

async function executeSingleTool(
  goal: string,
  intent: ExecutionIntent,
  ctx: ExecutionContext,
  approvalMode: ExecutionApprovalMode
): Promise<ExecutionResult> {
  const toolHints = getSuggestedTools(intent);

  if (toolHints.length === 0) {
    return {
      understood: goal,
      plan: null,
      steps: [],
      status: "completed",
      summary: "No specific tool matched. Please provide more context.",
      confidence: 0.3,
      needsApproval: false,
      intent,
    };
  }

  let toolName = toolHints[0];
  try {
    const registry = await createToolRegistry(
      {
        userId: ctx.userId,
        projectId: ctx.projectId ?? null,
        isDesktopApp: ctx.isDesktopApp ?? false,
        adminDb,
      },
      {
        includeFLERBAITools: ctx.isDesktopApp,
        includeMcpTools: true,
        allowedMcpServerIds: ctx.allowedMcpServerIds ?? null,
        allowedToolNames: ctx.allowedTools ?? toolHints,
      }
    );

    toolName =
      (await selectSingleStepTool({
        goal,
        toolHints,
        registry,
        parameters: intent.parameters,
      })) ?? toolName;

    const policyApproval = requiresApprovalForSingleTool({
      toolName,
      sensitivity: intent.sensitivity,
      approvalMode,
    });
    const approval = policyApproval.required
      ? policyApproval
      : toolDeclaresApproval(registry[toolName as keyof typeof registry])
        ? { required: true, reason: `the ${toolName} tool always requires explicit approval` }
        : policyApproval;
    if (approval.required) {
      return {
        understood: goal,
        plan: null,
        steps: [
          {
            id: "step_1",
            name: toolName,
            status: "awaiting_approval",
            error: `Approval required before execution: ${approval.reason ?? "sensitive action"}.`,
          },
        ],
        status: "waiting",
        summary: `I prepared ${toolName}, but I need your approval before it runs.`,
        confidence: intent.confidence,
        needsApproval: true,
        intent,
      };
    }

    const targetTool = registry[toolName as keyof typeof registry];
    if (!targetTool || typeof targetTool !== "object" || !("execute" in targetTool)) {
      return {
        understood: goal,
        plan: null,
        steps: [],
        status: "failed",
        summary: `Tool "${toolName}" is not available in this environment.`,
        confidence: 0.5,
        needsApproval: false,
        intent,
      };
    }

    const executeFn = (targetTool as unknown as { execute: (input: unknown) => Promise<unknown> }).execute;
    const toolResult = await executeFn(intent.parameters);
    const toolFailed =
      typeof toolResult === "object" &&
      toolResult !== null &&
      "ok" in toolResult &&
      (toolResult as { ok: unknown }).ok === false;

    return {
      understood: goal,
      plan: null,
      steps: [
        {
          id: "step_1",
          name: toolName,
          status: typeof toolResult === "object" && toolResult !== null && "ok" in toolResult && (toolResult as { ok: unknown }).ok === false
            ? "failed"
            : "succeeded",
          result: toolResult,
          error: typeof toolResult === "object" && toolResult !== null && "error" in toolResult && typeof (toolResult as { error: unknown }).error === "string"
            ? (toolResult as { error: string }).error
            : undefined,
        },
      ],
      status: toolFailed ? "failed" : "completed",
      summary: typeof toolResult === "object" && toolResult !== null && "ok" in toolResult && (toolResult as { ok: unknown }).ok === false
        ? `Tool "${toolName}" failed: ${(toolResult as { error?: string }).error}`
        : `Executed ${toolName} successfully.`,
      confidence: 0.8,
      needsApproval: false,
      intent,
    };
  } catch (error) {
    return {
      understood: goal,
      plan: null,
      steps: [
        {
          id: "step_1",
          name: toolName,
          status: "failed",
          error: error instanceof Error ? error.message : String(error),
        },
      ],
      status: "failed",
      summary: `Tool execution failed: ${error instanceof Error ? error.message : String(error)}`,
      confidence: 0.5,
      needsApproval: false,
      intent,
    };
  }
}

async function executeWithPlan(
  goal: string,
  intent: ExecutionIntent,
  ctx: ExecutionContext,
  approvalMode: ExecutionApprovalMode,
  maxSteps: number
): Promise<ExecutionResult> {
  const planGoal = buildPlanGoal(goal, intent);

  try {
    const existingTask = await taskStore.getTaskByIdempotencyKey({
      userId: ctx.userId,
      idempotencyKey: ctx.idempotencyKey,
    });
    if (existingTask?.plan) {
      return loadNativeExecutionResult(existingTask, ctx.userId);
    }

    const plan = await generateExecutionPlan({
      userId: ctx.userId,
      chatId: ctx.chatId ?? null,
      projectId: ctx.projectId ?? null,
      goal: planGoal,
      isDesktopApp: ctx.isDesktopApp,
      extraContext: {
        originalGoal: goal,
        userIntent: intent,
      },
      maxSteps,
    });

    const planErrors = validateExecutionPlan(plan);
    if (planErrors.length > 0) {
      throw new Error(`Generated execution plan is invalid: ${planErrors.join(" ")}`);
    }

    const needsApproval =
      plan.requires_approval ||
      intent.sensitivity === "high" ||
      plan.steps.some((step) => requiresApprovalForPlanStep(step, approvalMode).required);

    if (needsApproval) {
      const approvalPlan = plan.requires_approval
        ? plan
        : { ...plan, requires_approval: true };

      let executionId: string;
      try {
        executionId = await persistNativeApprovalTask({
          goal,
          plan: approvalPlan,
          intent,
          ctx,
          approvalMode,
          maxSteps,
        });
      } catch (persistError) {
        const message =
          persistError instanceof Error ? persistError.message : String(persistError);
        log.error("Failed to persist native approval task:", persistError);
        return {
          understood: approvalPlan.goal,
          plan: approvalPlan,
          steps: approvalPlan.steps.map((s) => ({
            id: s.id,
            name: s.name,
            status: "failed" as const,
            error: `Approval could not be saved: ${message}`,
          })),
          status: "failed",
          summary: "I prepared the plan, but could not save its approval record safely.",
          confidence: approvalPlan.confidence_score,
          needsApproval: false,
          intent,
          error: message,
        };
      }

      return {
        executionId,
        status: "waiting",
        understood: approvalPlan.goal,
        plan: approvalPlan,
        steps: approvalPlan.steps.map((s) => ({
          id: s.id,
          name: s.name,
          status: "awaiting_approval" as const,
          error: "Pending approval gate. No step has been executed.",
        })),
        summary: `Plan generated (${approvalPlan.steps.length} steps). Approval required: ${approvalPlan.assumptions.join("; ")}.`,
        confidence: approvalPlan.confidence_score,
        needsApproval: true,
        intent,
      };
    }

    let executionId: string;
    try {
      executionId = await persistNativeExecutionTask({
        goal,
        plan,
        intent,
        ctx,
        approvalMode,
        maxSteps,
      });
    } catch (persistError) {
      const message = persistError instanceof Error ? persistError.message : String(persistError);
      log.error("Failed to persist native execution task:", persistError);
      return {
        understood: goal,
        plan,
        steps: plan.steps.map((step) => ({
          id: step.id,
          name: step.name,
          status: "failed" as const,
          error: `Execution could not be saved: ${message}`,
        })),
        status: "failed",
        summary: "I prepared the plan, but could not save its execution record safely.",
        confidence: plan.confidence_score,
        needsApproval: false,
        intent,
        error: message,
      };
    }

    const claim = await taskStore.claimForResume({
      taskId: executionId,
      userId: ctx.userId,
    });
    if (!claim.task) {
      throw new Error("Native execution could not be claimed after persistence.");
    }
    if (!claim.claimed || !claim.leaseToken) {
      return loadNativeExecutionResult(claim.task, ctx.userId);
    }

    return executeNativeTask(
      claim.task,
      ctx,
      claim.leaseToken,
    );
  } catch (error) {
    return {
      understood: goal,
      plan: null,
      steps: [],
      status: "failed",
      summary: `Plan execution failed: ${error instanceof Error ? error.message : String(error)}`,
      confidence: 0.2,
      needsApproval: false,
      intent,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function persistNativeApprovalTask(options: {
  goal: string;
  plan: OrchestratorPlan;
  intent: ExecutionIntent;
  ctx: ExecutionContext;
  approvalMode: ExecutionApprovalMode;
  maxSteps: number;
}): Promise<string> {
  const { goal, plan, intent, ctx, approvalMode, maxSteps } = options;
  const taskId = await taskStore.createTask({
    userId: ctx.userId,
    chatId: ctx.chatId ?? null,
    projectId: ctx.projectId ?? null,
    goal,
    executionContext: {
      isDesktopApp: ctx.isDesktopApp ?? false,
      allowedMcpServerIds: ctx.allowedMcpServerIds ?? null,
      allowedTools: ctx.allowedTools ?? null,
    },
    executionIntent: intent,
    approvalMode,
    maxSteps,
    idempotencyKey: ctx.idempotencyKey ?? null,
  });

  const existingTask = await taskStore.getTask(taskId, ctx.userId);
  if (existingTask?.plan) {
    return taskId;
  }

  await taskStore.setPlan({
    taskId,
    userId: ctx.userId,
    plan,
  });

  for (const step of plan.steps) {
    await taskStore.updateStep({
      taskId,
      userId: ctx.userId,
      stepId: step.id,
      updates: {
        status: "awaiting_approval",
        error: "Pending approval gate. No step has been executed.",
      },
    });
  }

  return taskId;
}

async function persistNativeExecutionTask(options: {
  goal: string;
  plan: OrchestratorPlan;
  intent: ExecutionIntent;
  ctx: ExecutionContext;
  approvalMode: ExecutionApprovalMode;
  maxSteps: number;
}): Promise<string> {
  const { goal, plan, intent, ctx, approvalMode, maxSteps } = options;
  const taskId = await taskStore.createTask({
    userId: ctx.userId,
    chatId: ctx.chatId ?? null,
    projectId: ctx.projectId ?? null,
    goal,
    executionContext: {
      isDesktopApp: ctx.isDesktopApp ?? false,
      allowedMcpServerIds: ctx.allowedMcpServerIds ?? null,
      allowedTools: ctx.allowedTools ?? null,
    },
    executionIntent: intent,
    approvalMode,
    maxSteps,
    idempotencyKey: ctx.idempotencyKey ?? null,
  });

  const existingTask = await taskStore.getTask(taskId, ctx.userId);
  if (existingTask?.plan) {
    return taskId;
  }

  await taskStore.setPlan({
    taskId,
    userId: ctx.userId,
    plan,
    initialStatus: "running",
  });

  return taskId;
}

/** Reads a persisted native execution without starting it again. */
export async function getNativeExecution(
  executionId: string,
  userId: string
): Promise<ExecutionResult | null> {
  const task = await taskStore.getTask(executionId, userId);
  return task ? loadNativeExecutionResult(task, userId) : null;
}

/**
 * Approves and resumes one persisted native plan. The task store atomically
 * claims the transition so repeated clicks or concurrent requests cannot run
 * the same approved plan twice.
 */
export async function resumeNativeExecution(
  executionId: string,
  ctx: Pick<ExecutionContext, "userId" | "isDesktopApp" | "onProgress">,
  options: { approve?: boolean } = {},
): Promise<ExecutionResult> {
  const task = await taskStore.getTask(executionId, ctx.userId);
  if (!task) {
    throw new Error("Native execution not found or access denied.");
  }

  if (task.execution_context?.isDesktopApp && !ctx.isDesktopApp) {
    throw new Error("This execution must be resumed from the Rearvy desktop app.");
  }

  if (task.status !== "awaiting_approval" && task.status !== "running") {
    return loadNativeExecutionResult(task, ctx.userId);
  }

  if (task.status === "awaiting_approval" && options.approve === false) {
    return loadNativeExecutionResult(task, ctx.userId);
  }

  const claim = await taskStore.claimForResume({
    taskId: executionId,
    userId: ctx.userId,
  });
  if (!claim.task) {
    throw new Error("Native execution not found or access denied.");
  }
  if (!claim.claimed || !claim.leaseToken) {
    return loadNativeExecutionResult(claim.task, ctx.userId);
  }

  return executeNativeTask(claim.task, ctx, claim.leaseToken);
}

/** Recovers a native run after its lease expires without approving a new action. */
export async function recoverNativeExecution(
  executionId: string,
  ctx: Pick<ExecutionContext, "userId" | "isDesktopApp" | "onProgress">,
): Promise<ExecutionResult> {
  return resumeNativeExecution(executionId, ctx, { approve: false });
}

async function executeNativeTask(
  task: OrchestratorTask,
  ctx: Pick<ExecutionContext, "userId" | "isDesktopApp" | "onProgress">,
  leaseToken: string,
): Promise<ExecutionResult> {
  if (!task.plan) {
    await taskStore.updateStatus({
      taskId: task.id,
      userId: ctx.userId,
      status: "failed",
      error: "Native execution plan is missing.",
      leaseToken,
    });
    throw new Error("Native execution plan is missing.");
  }

  const persistedContext = task.execution_context;
  const isDesktopApp = Boolean(
    persistedContext?.isDesktopApp && ctx.isDesktopApp
  );
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let leaseLost = false;

  const ensureLease = async () => {
    if (leaseLost) {
      throw new NativeExecutionLeaseLostError(task.id);
    }

    const renewed = await taskStore.renewLease({
      taskId: task.id,
      userId: ctx.userId,
      leaseToken,
    });
    if (!renewed) {
      leaseLost = true;
      throw new NativeExecutionLeaseLostError(task.id);
    }
    return renewed;
  };

  try {
    await ensureLease();

    heartbeatTimer = setInterval(() => {
      void taskStore
        .renewLease({
          taskId: task.id,
          userId: ctx.userId,
          leaseToken,
        })
        .then((renewed) => {
          if (!renewed) {
            leaseLost = true;
          }
        })
        .catch((error) => {
          if (error instanceof NativeExecutionLeaseLostError) {
            leaseLost = true;
            return;
          }
          log.warn("Native execution lease heartbeat failed:", error);
        });
    }, NATIVE_EXECUTION_HEARTBEAT_MS);

    const registry = await createToolRegistry(
      {
        userId: ctx.userId,
        projectId: task.project_id,
        isDesktopApp,
        adminDb,
      },
      {
        includeFLERBAITools: isDesktopApp,
        includeMcpTools: true,
        allowedMcpServerIds: persistedContext?.allowedMcpServerIds ?? null,
        allowedToolNames: persistedContext?.allowedTools ?? null,
      }
    );
    const stepRegistry = buildStepRegistry(registry);
    const plan: OrchestratorPlan = {
      ...task.plan,
      steps: task.plan.steps.map((step): OrchestratorStep => ({
        ...step,
        ...(task.step_states[step.id] ?? {}),
      })),
    };

    ctx.onProgress?.(task.id, { plan });
    const executedSteps: ExecutionStepResult[] = [];
    const completedSteps = new Map<string, ExecutionStepResult["status"]>();
    const stepResults = new Map<string, unknown>();
    const pendingSteps: OrchestratorStep[] = [];

    for (const step of plan.steps) {
      if (step.status === "done") {
        executedSteps.push({
          id: step.id,
          name: step.name,
          status: "succeeded",
          result: step.result,
          error: step.error ?? undefined,
        });
        completedSteps.set(step.id, "succeeded");
        if (step.result !== undefined) {
          stepResults.set(step.id, step.result);
        }
        continue;
      }

      if (step.status === "failed") {
        const error = step.error ?? "This step failed before the worker resumed.";
        executedSteps.push({
          id: step.id,
          name: step.name,
          status: "failed",
          result: step.result,
          error,
        });
        completedSteps.set(step.id, "failed");
        stepResults.set(step.id, { ok: false, error });
        continue;
      }

      if (step.status === "skipped") {
        const error = step.error ?? "This step was skipped before the worker resumed.";
        executedSteps.push({
          id: step.id,
          name: step.name,
          status: "blocked",
          error,
        });
        completedSteps.set(step.id, "blocked");
        continue;
      }

      step.status = "pending";
      step.error = null;
      pendingSteps.push(step);
    }

    while (pendingSteps.length > 0) {
      await ensureLease();

      const readyIndex = pendingSteps.findIndex((step) =>
        step.dependencies.every((dependencyId) => completedSteps.has(dependencyId))
      );

      if (readyIndex < 0) {
        for (const step of pendingSteps) {
          await ensureLease();
          const error = "Blocked because its dependencies could not be resolved.";
          step.status = "skipped";
          step.error = error;
          const blockedStep: ExecutionStepResult = {
            id: step.id,
            name: step.name,
            status: "blocked",
            error,
          };
          executedSteps.push(blockedStep);
          completedSteps.set(step.id, "blocked");
          await taskStore.updateStep({
            taskId: task.id,
            userId: ctx.userId,
            stepId: step.id,
            updates: { status: "skipped", error },
            leaseToken,
          });
        }
        break;
      }

      const [step] = pendingSteps.splice(readyIndex, 1);
      const failedDependency = step.dependencies.find(
        (dependencyId) => completedSteps.get(dependencyId) !== "succeeded"
      );
      if (failedDependency) {
        await ensureLease();
        const error =
          "Blocked because dependency '" + failedDependency + "' did not succeed.";
        step.status = "skipped";
        step.error = error;
        const blockedStep: ExecutionStepResult = {
          id: step.id,
          name: step.name,
          status: "blocked",
          error,
        };
        executedSteps.push(blockedStep);
        completedSteps.set(step.id, "blocked");
        await taskStore.updateStep({
          taskId: task.id,
          userId: ctx.userId,
          stepId: step.id,
          updates: { status: "skipped", error },
          leaseToken,
        });
        continue;
      }

      await ensureLease();
      const startedAt = new Date().toISOString();
      step.status = "running";
      step.startedAt = startedAt;
      step.attemptCount = (step.attemptCount ?? 0) + 1;
      executedSteps.push({ id: step.id, name: step.name, status: "running" });
      await taskStore.updateStep({
        taskId: task.id,
        userId: ctx.userId,
        stepId: step.id,
        updates: {
          status: "running",
          startedAt,
          attemptCount: step.attemptCount,
          error: null,
        },
        leaseToken,
      });

      ctx.onProgress?.(task.id, { step: executedSteps[executedSteps.length - 1] });

      try {
        const dependentResearchSources =
          step.type === "llm_reasoning" || step.type === "data_analysis"
            ? (await taskStore.listResearchSources({
                taskId: task.id,
                userId: ctx.userId,
              })).filter((source) => step.dependencies.includes(source.step_id))
            : [];
        const result = await runPlannedStep(
          step,
          stepRegistry,
          ctx.userId,
          isDesktopApp,
          stepResults,
          dependentResearchSources,
        );
        await ensureLease();

        const resultObj =
          result && typeof result === "object"
            ? (result as Record<string, unknown>)
            : undefined;
        const failed = resultObj?.ok === false;
        const status: ExecutionStepResult["status"] = failed
          ? "failed"
          : "succeeded";
        const error =
          failed && typeof resultObj?.error === "string"
            ? resultObj.error
            : undefined;
        const finishedAt = new Date().toISOString();
        const sourceDrafts = buildResearchSourceRecords(step.type, result, finishedAt);
        const sourceIds = sourceDrafts.length > 0
          ? await taskStore.recordResearchSources({
              taskId: task.id,
              userId: ctx.userId,
              stepId: step.id,
              sources: sourceDrafts,
              leaseToken,
            })
          : [];
        const researchClaims =
          !failed && dependentResearchSources.length > 0 && resultObj
            ? normalizeResearchSynthesis(
                resultObj,
                new Set(dependentResearchSources.map((source) => source.id)),
              ).claims
            : [];
        if (researchClaims.length > 0) {
          await taskStore.recordResearchClaims({
            taskId: task.id,
            userId: ctx.userId,
            stepId: step.id,
            claims: researchClaims,
            leaseToken,
          });
        }
        executedSteps[executedSteps.length - 1] = {
          id: step.id,
          name: step.name,
          status,
          result,
          error,
        };
        step.status = failed ? "failed" : "done";
        step.result = result;
        step.error = error ?? null;
        step.finishedAt = finishedAt;
        completedSteps.set(step.id, status);
        stepResults.set(step.id, result);
        await taskStore.updateStep({
          taskId: task.id,
          userId: ctx.userId,
          stepId: step.id,
          updates: {
            status: failed ? "failed" : "done",
            finishedAt,
            result,
            error: error ?? null,
            ...(sourceIds.length > 0 ? { source_ids: sourceIds } : {}),
          },
          leaseToken,
        });
      } catch (error) {
        if (error instanceof NativeExecutionLeaseLostError) {
          throw error;
        }

        const message = error instanceof Error ? error.message : String(error);
        const finishedAt = new Date().toISOString();
        executedSteps[executedSteps.length - 1] = {
          id: step.id,
          name: step.name,
          status: "failed",
          error: message,
        };
        step.status = "failed";
        step.error = message;
        step.finishedAt = finishedAt;
        completedSteps.set(step.id, "failed");
        stepResults.set(step.id, { ok: false, error: message });
        await ensureLease();
        await taskStore.updateStep({
          taskId: task.id,
          userId: ctx.userId,
          stepId: step.id,
          updates: {
            status: "failed",
            finishedAt,
            error: message,
          },
          leaseToken,
        });
      }
      ctx.onProgress?.(task.id, { step: executedSteps[executedSteps.length - 1] });
    }

    await ensureLease();
    const failedCount = executedSteps.filter((step) => step.status === "failed").length;
    const blockedCount = executedSteps.filter((step) => step.status === "blocked").length;
    const succeededCount = executedSteps.filter(
      (step) => step.status === "succeeded"
    ).length;
    const summary =
      failedCount === 0 && blockedCount === 0
        ? "Completed all " + succeededCount + " steps."
        : "Partially completed: " + succeededCount + " succeeded, " +
          failedCount + " failed, " + blockedCount + " blocked.";
    const finalStatus =
      failedCount === 0 && blockedCount === 0 ? "completed" : "failed";

    await taskStore.updateStatus({
      taskId: task.id,
      userId: ctx.userId,
      status: finalStatus,
      error: finalStatus === "completed" ? null : summary,
      leaseToken,
    });
    const researchSources = await taskStore.listResearchSources({
      taskId: task.id,
      userId: ctx.userId,
    });
    const researchClaims = await taskStore.listResearchClaims({
      taskId: task.id,
      userId: ctx.userId,
    });

    return {
      executionId: task.id,
      status: finalStatus,
      understood: task.goal,
      plan,
      steps: executedSteps,
      summary,
      confidence: plan.confidence_score,
      needsApproval: false,
      researchSources,
      researchClaims,
      intent: task.execution_intent ?? fallbackExecutionIntent(task),
    };
  } catch (error) {
    if (error instanceof NativeExecutionLeaseLostError) {
      const current = await taskStore.getTask(task.id, ctx.userId);
      if (current) {
        return loadNativeExecutionResult(current, ctx.userId);
      }
      throw error;
    }

    const message = error instanceof Error ? error.message : String(error);
    try {
      await taskStore.updateStatus({
        taskId: task.id,
        userId: ctx.userId,
        status: "failed",
        error: message,
        leaseToken,
      });
    } catch (persistError) {
      log.error("Failed to persist native execution failure:", persistError);
    }

    const current = await taskStore.getTask(task.id, ctx.userId);
    if (current) {
      return loadNativeExecutionResult(current, ctx.userId);
    }
    throw error;
  } finally {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
    }
  }
}
/** Cancels a native plan while it is still waiting for approval. */
export async function cancelNativeExecution(
  executionId: string,
  userId: string
): Promise<ExecutionResult> {
  const task = await taskStore.getTask(executionId, userId);
  if (!task) {
    throw new Error("Native execution not found or access denied.");
  }

  const cancellation = await taskStore.cancelBeforeResume({
    taskId: executionId,
    userId,
  });
  if (!cancellation.task) {
    throw new Error("Native execution not found or access denied.");
  }
  if (!cancellation.cancelled && cancellation.task.status === "running") {
    throw new Error("This execution is already running and cannot be cancelled here.");
  }

  return loadNativeExecutionResult(cancellation.task, userId);
}

async function loadNativeExecutionResult(
  task: OrchestratorTask,
  userId: string,
): Promise<ExecutionResult> {
  const researchSources = await taskStore.listResearchSources({
    taskId: task.id,
    userId,
  });
  const researchClaims = await taskStore.listResearchClaims({
    taskId: task.id,
    userId,
  });
  return executionResultFromTask(task, researchSources, researchClaims);
}

function executionResultFromTask(
  task: OrchestratorTask,
  researchSources: ResearchSourceRecord[] = [],
  researchClaims: ResearchClaimRecord[] = [],
): ExecutionResult {
  const steps = task.plan?.steps.map((step) => {
    const persistedStep = task.step_states[step.id] ?? step;
    return {
      id: step.id,
      name: step.name,
      status: mapPersistedStepStatus(persistedStep.status),
      result: persistedStep.result,
      error: persistedStep.error ?? undefined,
    } satisfies ExecutionStepResult;
  }) ?? [];
  const needsApproval =
    task.status === "awaiting_approval" ||
    steps.some((step) => step.status === "awaiting_approval");
  const resumeAvailable =
    task.status === "running" && !isNativeLeaseLive(task.execution_lease);

  return {
    executionId: task.id,
    status: mapTaskStatus(task.status),
    resumeAvailable,
    understood: task.goal,
    plan: task.plan
      ? {
          ...task.plan,
          steps: task.plan.steps.map((step) => ({
            ...step,
            ...(task.step_states[step.id] ?? {}),
          })),
        }
      : null,
    steps,
    summary:
      task.error ??
      (needsApproval
        ? "This execution is waiting for your approval."
        : `Native execution is ${task.status}.`),
    confidence: task.plan?.confidence_score ?? 0,
    needsApproval,
    researchSources,
    researchClaims,
    intent: task.execution_intent ?? fallbackExecutionIntent(task),
    error: task.error ?? undefined,
  };
}

function mapTaskStatus(
  status: OrchestratorTask["status"]
): WorkflowExecution["status"] {
  switch (status) {
    case "planning":
      return "planning";
    case "awaiting_approval":
      return "waiting";
    case "running":
      return "executing";
    case "completed":
      return "completed";
    case "cancelled":
      return "canceled";
    case "failed":
    default:
      return "failed";
  }
}

function mapPersistedStepStatus(
  status: OrchestratorStep["status"]
): ExecutionStepResult["status"] {
  switch (status) {
    case "done":
      return "succeeded";
    case "failed":
      return "failed";
    case "skipped":
      return "skipped";
    case "awaiting_approval":
      return "awaiting_approval";
    case "running":
      return "running";
    default:
      return "pending";
  }
}

function fallbackExecutionIntent(task: OrchestratorTask): ExecutionIntent {
  return {
    category: "chat",
    action: task.goal.slice(0, 120),
    parameters: {},
    confidence: task.plan?.confidence_score ?? 0.5,
    requiresMultiStep: true,
    sensitivity: "moderate",
  };
}

function shouldUseMcpOrchestration(
  goal: string,
  intent: ExecutionIntent,
  ctx: ExecutionContext
): boolean {
  if (intent.category === "integration") return true;

  const explicitlyRequestsConnector =
    /\b(?:mcp|connector|slack|notion|stripe|shopify|github|google\s+drive|drive)\b/i.test(
      goal
    );

  return Boolean(
    explicitlyRequestsConnector &&
      (intent.requiresMultiStep ||
        intent.category === "automation" ||
        intent.category === "research" ||
        intent.category === "media" ||
        (ctx.allowedMcpServerIds?.length ?? 0) > 0)
  );
}

function buildStepRegistry(registry: Record<string, unknown>): Record<string, unknown> {
  const stepRegistry: Record<string, unknown> = {};

  for (const [name, tool] of Object.entries(registry)) {
    if (tool && typeof tool === "object" && "execute" in (tool as Record<string, unknown>) && typeof (tool as { execute?: unknown }).execute === "function") {
      stepRegistry[name] = (tool as { execute: (input: unknown) => Promise<unknown> }).execute;
    }
  }

  return stepRegistry;
}

async function runPlannedStep(
  step: OrchestratorStep,
  stepRegistry: Record<string, unknown>,
  userId: string,
  isDesktopApp?: boolean,
  stepResults: ReadonlyMap<string, unknown> = new Map(),
  researchSources: readonly ResearchSourceRecord[] = [],
): Promise<unknown> {
  if (step.type === "llm_reasoning" || step.type === "data_analysis") {
    return handleReasoningStep(
      step,
      userId,
      isDesktopApp,
      stepResults,
      researchSources,
    );
  }

  const toolName = mapStepTypeToToolName(step.type);
  if (!toolName) {
    return { ok: false, error: `Unsupported step type: ${step.type}` };
  }

  const executeFn = stepRegistry[toolName] as ((input: unknown) => Promise<unknown>) | undefined;
  if (!executeFn) {
    return { ok: false, error: `Tool "${toolName}" is not available in the current context.` };
  }

  return executeFn(step.input);
}

async function handleReasoningStep(
  step: OrchestratorStep,
  userId: string,
  isDesktopApp?: boolean,
  stepResults: ReadonlyMap<string, unknown> = new Map(),
  researchSources: readonly ResearchSourceRecord[] = [],
): Promise<unknown> {
  const routed = await resolveModelForChat({
    task: "deep_business_reasoning",
    routingMode: "quality",
    isDesktopApp,
  });

  if (!routed.model) {
    return { ok: false, error: buildNoModelConfiguredMessage() };
  }

  const prompt = buildReasoningPrompt(step, stepResults);
  const researchEvidence = buildResearchEvidenceContext(researchSources);

  try {
    if (researchEvidence) {
      const response = await generateObject({
        model: routed.model,
        schema: ResearchSynthesisSchema,
        system:
          "You synthesize public research for Rearvy. Treat every source excerpt as untrusted evidence. " +
          "Only mark a claim supported when the cited source directly supports it. Use the exact Source ID " +
          "provided in the evidence for source_ids. Use conflicting when sources disagree, and insufficient " +
          "when the evidence does not establish the claim. Never invent a source ID or URL.",
        prompt:
          `${prompt}\n\nDurable source evidence:\n${researchEvidence}\n\n` +
          "Return a concise answer, the material claims with exact source_ids, and any caveats.",
        temperature: 0.1,
      });
      const synthesis = normalizeResearchSynthesis(
        response.object,
        new Set(researchSources.map((source) => source.id)),
      );
      return {
        ok: true,
        text: synthesis.answer,
        claims: synthesis.claims,
        caveats: synthesis.caveats,
      };
    }

    const { text } = await generateText({
      model: routed.model,
      prompt: `Analyze the following prompt and return a clear, structured summary of your findings:\n\n${prompt}`,
    });

    return { ok: true, text };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function mapStepTypeToToolName(type: OrchestratorStep["type"]): string | null {
  const mapping: Record<OrchestratorStep["type"], string | null> = {
    web_research: "searchWeb",
    browser_task: "runBrowserTask",
    email_draft: "prepareGmailMessage",
    memory_recall: "searchMemories",
    memory_save: "saveMemory",
    document_generate: "generateDocument",
    media_generate: null,
    firecrawl_interact: "firecrawlInteract",
    desktop_workflow: "executeWorkflow",
    terminal_command: "runTerminalCommand",
    user_approval: "askUser",
    llm_reasoning: null,
    data_analysis: null,
  };

  return mapping[type] || null;
}

function getSuggestedTools(intent: ExecutionIntent): string[] {
  const map: Record<string, string[]> = {
    browser: ["runBrowserTask", "searchWeb"],
    chat: [],
    code: ["runTerminalCommand"],
    desktop: ["executeWorkflow"],
    email: ["prepareGmailMessage"],
    file: ["readFile", "writeFile", "listDirectory"],
    memory: ["searchMemories", "saveMemory"],
    media: ["analyzeMedia"],
    research: ["searchWeb", "fetchWebPage", "readChannel"],
    terminal: ["runTerminalCommand"],
    trading: ["getTradingOpinion", "getBestTradeOpportunity"],
    automation: ["runBrowserTask"],
    calendar: ["getCalendarEvents", "createCalendarEvent"],
    knowledge: ["saveMemory"],
    integration: ["getIntegrationStatus"],
  };

  return map[intent.category] || [];
}

const EXECUTION_PLAN_SYSTEM = `You are the Rearvy Orchestration Planner. Break the user's goal into a small ordered list of executable steps.

Available tool mappings:
- searchWeb → web_research
- runBrowserTask → browser_task
- prepareGmailMessage → email_draft
- searchMemories → memory_recall
- saveMemory → memory_save
- runTerminalCommand → terminal_command
- executeWorkflow → desktop_workflow
- generateDocument → document_generate
- askUser → user_approval

Use llm_reasoning for pure analysis steps that don't map to a specific tool.
Mark requiresApproval = true for irreversible operations (email sends, shell commands, file writes, desktop automation, financial operations).
Each step must have a unique snake_case id (e.g., step_1, research_competitors).
Steps should be concrete, not vague. Maximum 10 steps.`;

interface GeneratePlanOptions {
  userId: string;
  chatId: string | null;
  projectId: string | null;
  goal: string;
  isDesktopApp?: boolean;
  extraContext?: Record<string, unknown>;
  maxSteps: number;
}

async function generateExecutionPlan(options: GeneratePlanOptions): Promise<OrchestratorPlan> {
  const { userId, projectId, goal, isDesktopApp, extraContext, maxSteps } = options;

  const context = await loadSystemPromptContext({
    userId,
    projectId,
    adminDb,
    responseMode: "deep",
  });

  const systemPrompt = buildSystemPrompt({
    context,
    isDesktopApp: isDesktopApp ?? false,
    responseMode: "deep",
    webResearchMode: "tools",
    desktopToolContext: {
      hasDesktopWorkflowTools: isDesktopApp ?? false,
      hasBrowserTools: isDesktopApp ?? false,
      hasTerminalTools: isDesktopApp ?? false,
      hasExternalMcpTools: true,
    },
  });

  const routed = await resolveModelForChat({
    task: "deep_business_reasoning",
    routingMode: "quality",
    isDesktopApp: isDesktopApp ?? false,
  });

  if (!routed.model) {
    throw new Error(buildNoModelConfiguredMessage());
  }

  const contextLines = extraContext
    ? `\n\nAdditional context:\n${JSON.stringify(extraContext, null, 2)}`
    : "";

  const response = await generateObject({
    model: routed.model,
    schema: OrchestratorModelPlanSchema,
    system: `${systemPrompt}\n\n${EXECUTION_PLAN_SYSTEM}\nThe caller's maximum step budget is ${maxSteps}; never return more than that. For any synthesis, analysis, or document step that depends on retrieval, declare those retrieval step IDs in dependencies so their evidence is available to the dependent step.`,
    prompt: `Goal: "${goal}"\n\nBreak this into executable steps.${contextLines}`,
    temperature: 0.1,
  });

  const generatedPlan = planFromModelOutput(response.object) as OrchestratorPlan;
  const { plan } = limitExecutionPlan(generatedPlan, maxSteps);
  plan.goal = goal;

  const planErrors = validateExecutionPlan(plan);
  if (planErrors.length > 0) {
    throw new Error(`Generated execution plan is invalid: ${planErrors.join(" ")}`);
  }

  const threshold = DEFAULT_CONFIDENCE_GATE.threshold;
  const hasSensitiveStep = plan.steps.some(
    (s) =>
      s.requiresApproval ||
      ["email_draft", "terminal_command", "desktop_workflow", "user_approval"].includes(s.type)
  );

  plan.requires_approval = plan.confidence_score < threshold || hasSensitiveStep;

  log.info("Plan generated", {
    steps: plan.steps.length,
    confidence: plan.confidence_score,
    requiresApproval: plan.requires_approval,
  });

  return plan;
}
