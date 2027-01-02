import type { ExecutionContext } from "./brain";

/** A single request can receive both live updates and a final persisted snapshot. */
export function createProgressReporter(
  send: (event: string, data: Record<string, unknown>) => void,
): NonNullable<ExecutionContext["onProgress"]> {
  const delivered = new Set<string>();
  let disconnected = false;
  function emit(taskId: string, event: string, data: Record<string, unknown>) {
    const key = JSON.stringify([taskId, event, data.step_id]);
    if (disconnected || delivered.has(key)) return;
    try {
      send(event, { ...data, task_id: taskId });
      delivered.add(key);
    } catch {
      // A closed browser stream must never turn a committed tool call into a retry.
      disconnected = true;
    }
  }
  return (taskId, update) => {
    if ("plan" in update) return emit(taskId, "plan_generated", { plan: update.plan });
    const { step } = update;
    const info = { step_id: step.id, step_name: step.name };
    switch (step.status) {
      case "running":
        return emit(taskId, "step_started", info);
      case "succeeded":
        return emit(taskId, "step_done", { ...info, result: step.result });
      case "blocked":
      case "failed":
        return emit(taskId, "step_failed", {
          ...info, error: step.error || "The execution step failed.",
        });
    }
  };
}
