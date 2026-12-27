import { nextScheduleRun, type ScheduleParams } from "./schedule";
import type { FlowDefinition, FlowItem, FlowNodeDef, FlowRecord, FlowRunMode } from "./types";

/** Trigger helpers shared by the runner, the webhook intake and the chat tools. */

export function triggerNodes(definition: FlowDefinition): FlowNodeDef[] {
  return definition.nodes.filter((n) => n.type.startsWith("trigger."));
}

export function nodesOfType(definition: FlowDefinition, type: string): FlowNodeDef[] {
  return definition.nodes.filter((n) => n.type === type);
}

/** Which trigger a given kind of run starts from. */
export function pickTrigger(
  definition: FlowDefinition,
  mode: FlowRunMode,
  requested?: string | null
): FlowNodeDef | null {
  const triggers = triggerNodes(definition);
  if (requested) return triggers.find((t) => t.name === requested) ?? null;
  if (mode === "sub_flow") return triggers.find((t) => t.type === "trigger.sub_flow") ?? null;
  if (mode === "error") return triggers.find((t) => t.type === "trigger.error") ?? null;
  if (mode === "schedule") return triggers.find((t) => t.type === "trigger.schedule") ?? null;
  if (mode === "webhook") return triggers.find((t) => t.type === "trigger.webhook") ?? null;
  // A person running it by hand: the manual trigger if there is one, otherwise whatever starts it.
  return triggers.find((t) => t.type === "trigger.manual") ?? triggers[0] ?? null;
}

export function scheduleNodes(definition: FlowDefinition) {
  return nodesOfType(definition, "trigger.schedule");
}

/** Next fire time for every schedule trigger, from `from`. */
export function computeScheduleState(definition: FlowDefinition, from: Date): FlowRecord["schedule_state"] {
  const state: FlowRecord["schedule_state"] = {};
  for (const node of scheduleNodes(definition)) {
    state[node.name] = {
      next_run_at: nextScheduleRun(node.parameters as unknown as ScheduleParams, definition.settings.timezone, from),
      last_slot: null,
    };
  }
  return state;
}

export function earliestRun(state: FlowRecord["schedule_state"]): string | null {
  const times = Object.values(state).map((s) => s.next_run_at).filter(Boolean);
  return times.length > 0 ? times.sort()[0] : null;
}

export function webhookItems(input: {
  method: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: unknown;
}): FlowItem[] {
  return [{ json: { method: input.method, query: input.query, headers: input.headers, body: input.body ?? null } }];
}

export function errorItems(input: {
  flowId: string;
  flowName: string;
  runId: string;
  node: string | null;
  message: string;
  failedAt: string;
}): FlowItem[] {
  return [
    {
      json: {
        automation: { id: input.flowId, name: input.flowName },
        runId: input.runId,
        node: input.node,
        message: input.message,
        failedAt: input.failedAt,
      },
    },
  ];
}
