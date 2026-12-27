import type { OrchestratorStep, OrchestratorTask } from "./types";

export const DEFAULT_NATIVE_EXECUTION_LEASE_MS = 5 * 60_000;
export const NATIVE_EXECUTION_HEARTBEAT_MS = 60_000;

export type NativeExecutionRecovery = {
  safeRunningStepIds: string[];
  uncertainRunningStepIds: string[];
};

/**
 * Read and reasoning steps can be replayed after a worker disappears. Steps
 * that may write to a local or external system need a human decision because a
 * crashed worker may have completed the side effect before losing its receipt.
 */
export function isReplaySafeNativeStep(step: Pick<OrchestratorStep, "type" | "requiresApproval">): boolean {
  return (
    !step.requiresApproval &&
    ["web_research", "memory_recall", "data_analysis", "llm_reasoning"].includes(step.type)
  );
}

export function classifyExpiredNativeExecution(
  task: Pick<OrchestratorTask, "step_states">,
): NativeExecutionRecovery {
  const safeRunningStepIds: string[] = [];
  const uncertainRunningStepIds: string[] = [];

  for (const step of Object.values(task.step_states)) {
    if (step.status !== "running") {
      continue;
    }

    if (isReplaySafeNativeStep(step)) {
      safeRunningStepIds.push(step.id);
    } else {
      uncertainRunningStepIds.push(step.id);
    }
  }

  return { safeRunningStepIds, uncertainRunningStepIds };
}

export function isNativeLeaseLive(
  lease: OrchestratorTask["execution_lease"],
  now = new Date(),
): boolean {
  if (!lease?.expires_at) {
    return false;
  }

  const expiresAt = new Date(lease.expires_at);
  return Number.isFinite(expiresAt.getTime()) && expiresAt.getTime() > now.getTime();
}
