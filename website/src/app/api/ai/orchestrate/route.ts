import { requireAuth } from "@/lib/firebase/middleware";
import {
  cancelNativeExecution,
  executeGoal,
  recoverNativeExecution,
  resumeNativeExecution,
  type ExecutionContext,
  type ExecutionResult,
} from "@/lib/ai/execution/brain";
import { serializeExecutionResult } from "@/lib/ai/execution/serialization";
import {
  normalizeExecutionApprovalMode,
  normalizeExecutionMaxSteps,
} from "@/lib/ai/execution/policy";
import { createServerLogger } from "@/lib/server-logger";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 300;

const log = createServerLogger("Api:Orchestrate");
const encoder = new TextEncoder();

type OrchestrationAction = "start" | "approve" | "resume" | "cancel";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function readAction(value: unknown): OrchestrationAction {
  return value === "approve" || value === "resume" || value === "cancel"
    ? value
    : "start";
}

/** Sends one compatibility event down the shared execution stream. */
function sendSSE(
  controller: ReadableStreamDefaultController,
  eventName: string,
  data: Record<string, unknown>,
) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  controller.enqueue(encoder.encode(payload));
}

function executionTaskId(result: ExecutionResult, fallback: string | null) {
  return result.executionId ?? fallback ?? "";
}

function emitExecutionEvents(
  controller: ReadableStreamDefaultController,
  result: ExecutionResult,
  fallbackTaskId: string | null,
) {
  const serialized = serializeExecutionResult(result);
  const taskId = executionTaskId(result, fallbackTaskId);
  const stepsCompleted = result.steps.filter(
    (step) => step.status === "succeeded",
  ).length;
  const stepsFailed = result.steps.filter((step) =>
    ["failed", "blocked"].includes(step.status),
  ).length;

  if (result.plan) {
    sendSSE(controller, "plan_generated", {
      plan: result.plan,
      task_id: taskId,
    });
  }

  for (const step of result.steps) {
    if (step.status === "running") {
      sendSSE(controller, "step_started", {
        step_id: step.id,
        step_name: step.name,
        task_id: taskId,
      });
    } else if (step.status === "succeeded") {
      sendSSE(controller, "step_done", {
        step_id: step.id,
        step_name: step.name,
        result: step.result,
        task_id: taskId,
      });
    } else if (["failed", "blocked"].includes(step.status)) {
      sendSSE(controller, "step_failed", {
        step_id: step.id,
        step_name: step.name,
        error: step.error || "The execution step failed.",
        task_id: taskId,
      });
    }
  }

  if (result.needsApproval) {
    sendSSE(controller, "approval_required", {
      task_id: taskId,
      reason: "user_approval_required",
      plan: result.plan,
      execution: serialized.execution,
    });
    return;
  }

  if (!serialized.ok) {
    sendSSE(controller, "orchestration_error", {
      task_id: taskId,
      error: result.error || result.summary || "The execution did not complete.",
      execution: serialized.execution,
    });
    return;
  }

  sendSSE(controller, "orchestration_complete", {
    task_id: taskId,
    summary: result.summary,
    steps_completed: stepsCompleted,
    steps_failed: stepsFailed,
    execution: serialized.execution,
  });
}

function desktopRequest(req: NextRequest): boolean {
  const desktopHeader = req.headers.get("x-rearvy-desktop") || "";
  return (
    desktopHeader === "1" ||
    desktopHeader.toLowerCase() === "true" ||
    req.headers.get("user-agent")?.toLowerCase().includes("electron") === true
  );
}

/**
 * POST /api/ai/orchestrate
 *
 * Compatibility SSE endpoint backed by the shared execution brain. Older
 * clients keep receiving the established event names, while execution uses
 * the same policy, owner checks, leases, recovery, and source ledger as the
 * direct execution API.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth.error) return auth.error;

  let payload: Record<string, unknown>;
  try {
    const body: unknown = await req.json();
    if (!isRecord(body)) {
      return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
    payload = body;
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const action = readAction(payload.action);
  const goal = readString(payload.goal ?? payload.prompt);
  const chatId = readString(payload.chatId);
  const projectId = readString(payload.projectId);
  const taskId = readString(payload.taskId);
  const rawIdempotencyKey = req.headers.get("idempotency-key") ?? payload.idempotencyKey;
  const idempotencyKey = readString(rawIdempotencyKey);

  if (action === "start" && !goal) {
    return new Response(JSON.stringify({ error: "Missing required field: goal" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (action !== "start" && !taskId) {
    return new Response(JSON.stringify({ error: "Missing required field: taskId" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (idempotencyKey && idempotencyKey.length > 256) {
    return new Response(
      JSON.stringify({ error: "Idempotency-Key must be 256 characters or fewer." }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  const userId = auth.user!.uid;
  const isDesktopApp = desktopRequest(req);
  const approvalMode = normalizeExecutionApprovalMode(payload.approvalMode);
  const maxSteps = normalizeExecutionMaxSteps(payload.maxSteps);

  const stream = new ReadableStream({
    async start(controller) {
      try {
        let result: ExecutionResult;

        if (action === "start") {
          const context: ExecutionContext = {
            userId,
            chatId,
            projectId,
            isDesktopApp,
            idempotencyKey,
            approvalMode,
            maxSteps,
            allowedMcpServerIds: Array.isArray(payload.allowedMcpServerIds)
              ? payload.allowedMcpServerIds.filter(
                  (entry): entry is string => typeof entry === "string",
                )
              : null,
            allowedTools: Array.isArray(payload.allowedTools)
              ? payload.allowedTools.filter(
                  (entry): entry is string => typeof entry === "string",
                )
              : null,
          };
          result = await executeGoal(goal!, context);
        } else if (action === "approve") {
          result = await resumeNativeExecution(
            taskId!,
            { userId, isDesktopApp },
            { approve: true },
          );
        } else if (action === "resume") {
          result = await recoverNativeExecution(taskId!, {
            userId,
            isDesktopApp,
          });
        } else {
          result = await cancelNativeExecution(taskId!, userId);
        }

        emitExecutionEvents(controller, result, taskId);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log.error("Shared orchestration execution failed:", error);
        sendSSE(controller, "orchestration_error", {
          task_id: taskId ?? "",
          error: message,
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
