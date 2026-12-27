import { flowSummary, saveAutomation, setActive, type AutomationContext, type SaveResult } from "./api";
import { validateScheduleParams, type ScheduleParams } from "./schedule";
import { getFlow, listRuns } from "./store";
import { FlowError, type FlowAppearance, type FlowDefinition, type FlowNodeDef, type FlowRunRecord } from "./types";
import type { AgentAccess } from "./services-types";

/**
 * What the Automations page edits. An "instruction" automation is the shape
 * the page creates: one trigger, one AI-worker step, and optionally a step
 * that posts the worker's report in chat. Anything else is a "workflow" built
 * in chat; the page can change its name, look and schedule, but its steps are
 * edited in chat.
 */

export const AGENT_NODE = "AI worker";
export const NOTIFY_NODE = "Tell me";
const SCHEDULE_NODE = "Schedule";
const MANUAL_NODE = "Run on request";

export const APPEARANCE_COLORS = ["default", "slate", "red", "orange", "yellow", "lime", "teal", "green", "blue", "purple", "pink"] as const;
const ICON_NAME = /^[a-z0-9-]{1,40}$/;

export type InstructionSettings = {
  instructions: string;
  access: AgentAccess;
  notify: boolean;
  /** null: runs only when the owner asks. */
  schedule: ScheduleParams | null;
};

export type EditorView =
  | ({ kind: "instructions" } & InstructionSettings)
  | { kind: "workflow"; schedule: ScheduleParams | null; scheduleEditable: boolean };

export function cleanAppearance(value: unknown): FlowAppearance | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  const icon = typeof raw.icon === "string" && ICON_NAME.test(raw.icon) ? raw.icon : null;
  const color = typeof raw.color === "string" && (APPEARANCE_COLORS as readonly string[]).includes(raw.color) ? raw.color : null;
  return { icon, color };
}

/** Accepts only the schedule shapes the page can produce and the engine can run. */
export function cleanSchedule(value: unknown): ScheduleParams | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object") throw new FlowError("validation", "The schedule is not valid.");
  const raw = value as Record<string, unknown>;
  const params: ScheduleParams = { mode: raw.mode as ScheduleParams["mode"] };
  if (raw.everyMinutes !== undefined) params.everyMinutes = Number(raw.everyMinutes);
  if (raw.minute !== undefined) params.minute = Number(raw.minute);
  if (typeof raw.time === "string") params.time = raw.time;
  if (Array.isArray(raw.days)) params.days = raw.days.filter((d): d is string => typeof d === "string");
  if (raw.dayOfMonth !== undefined) params.dayOfMonth = Number(raw.dayOfMonth);
  if (typeof raw.cron === "string") params.cron = raw.cron;
  const issues = validateScheduleParams(params as unknown as Record<string, unknown>);
  if (!["interval", "hourly", "daily", "weekly", "monthly", "cron"].includes(params.mode)) issues.unshift("Choose how often it runs.");
  if (issues.length > 0) throw new FlowError("validation", issues[0]);
  return params;
}

export function buildInstructionDefinition(settings: InstructionSettings, timezone: string) {
  const trigger: FlowNodeDef = settings.schedule
    ? { name: SCHEDULE_NODE, type: "trigger.schedule", parameters: settings.schedule as unknown as Record<string, unknown> }
    : { name: MANUAL_NODE, type: "trigger.manual", parameters: {} };
  const nodes: FlowNodeDef[] = [
    trigger,
    { name: AGENT_NODE, type: "ai.agent", parameters: { instructions: settings.instructions, access: settings.access }, settings: { timeoutMs: 120_000 } },
  ];
  const connections = [{ from: trigger.name, to: AGENT_NODE }];
  if (settings.notify) {
    nodes.push({ name: NOTIFY_NODE, type: "app.notify", parameters: { title: "{{ $json.title }}", message: "{{ $json.summary }}", severity: "info" } });
    connections.push({ from: AGENT_NODE, to: NOTIFY_NODE });
  }
  return { nodes, connections, settings: { timezone } };
}

function scheduleTriggers(definition: FlowDefinition) {
  return definition.nodes.filter((node) => node.type === "trigger.schedule" && !node.settings?.disabled);
}

export function readEditorView(definition: FlowDefinition): EditorView {
  const agents = definition.nodes.filter((node) => node.type === "ai.agent");
  const triggers = definition.nodes.filter((node) => node.type.startsWith("trigger."));
  const others = definition.nodes.filter((node) => !node.type.startsWith("trigger.") && node.type !== "ai.agent" && node.type !== "app.notify");
  const notifies = definition.nodes.filter((node) => node.type === "app.notify");
  const simpleTrigger = triggers.length === 1 && (triggers[0].type === "trigger.schedule" || triggers[0].type === "trigger.manual");
  if (agents.length === 1 && others.length === 0 && notifies.length <= 1 && simpleTrigger) {
    const agent = agents[0];
    return {
      kind: "instructions",
      instructions: typeof agent.parameters.instructions === "string" ? agent.parameters.instructions : "",
      access: cleanAccess(agent.parameters.access, "standard"),
      notify: notifies.length === 1,
      schedule: triggers[0].type === "trigger.schedule" ? (triggers[0].parameters as unknown as ScheduleParams) : null,
    };
  }
  const schedules = scheduleTriggers(definition);
  return {
    kind: "workflow",
    schedule: schedules.length === 1 ? (schedules[0].parameters as unknown as ScheduleParams) : null,
    scheduleEditable: schedules.length === 1,
  };
}

/** The run's own short title: the AI worker's `title`, when the run produced one. */
export function runTitle(run: Pick<FlowRunRecord, "result_preview">): string | null {
  const preview = Array.isArray(run.result_preview) ? run.result_preview : [];
  for (const entry of preview) {
    if (entry && typeof entry === "object" && typeof (entry as Record<string, unknown>).title === "string") {
      const title = ((entry as Record<string, unknown>).title as string).trim();
      if (title) return title.slice(0, 120);
    }
  }
  return null;
}

export function runSummaryText(run: Pick<FlowRunRecord, "result_preview">): string | null {
  const preview = Array.isArray(run.result_preview) ? run.result_preview : [];
  for (const entry of preview) {
    if (entry && typeof entry === "object" && typeof (entry as Record<string, unknown>).summary === "string") {
      return ((entry as Record<string, unknown>).summary as string).slice(0, 6_000);
    }
  }
  return null;
}

export function runLineForPage(run: FlowRunRecord) {
  return {
    runId: run.id,
    automationId: run.flow_id,
    automation: run.flow_name,
    status: run.status,
    mode: run.mode,
    title: runTitle(run),
    startedAt: run.started_at ?? run.created_at,
    finishedAt: run.finished_at,
    error: run.error ? `${run.error.node ? `${run.error.node}: ` : ""}${run.error.message}` : null,
    waitingForApproval: run.waiting.some((w) => w.kind === "approval"),
  };
}

function cleanAccess(value: unknown, fallback: AgentAccess): AgentAccess {
  return value === "standard" || value === "routine" || value === "full" ? value : fallback;
}

function cleanInstructions(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new FlowError("validation", "Write the instructions the AI worker should follow.");
  if (text.length > 8000) throw new FlowError("validation", "Instructions can be at most 8,000 characters.");
  return text;
}

function cleanTimezone(value: unknown, fallback: string): string {
  if (typeof value !== "string" || !value.trim()) return fallback;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return value;
  } catch {
    return fallback;
  }
}

export type EditorInput = {
  name?: unknown;
  appearance?: unknown;
  instructions?: unknown;
  access?: unknown;
  notify?: unknown;
  schedule?: unknown;
  timezone?: unknown;
  expectedVersion?: unknown;
  activate?: unknown;
};

function failed(result: SaveResult): never {
  if (result.saved) throw new Error("unreachable");
  throw new FlowError("validation", result.errors[0] ?? "The automation could not be saved.");
}

/** Creates an instruction automation from the page and, by default, turns it on. */
export async function createInstructionAutomation(ctx: AutomationContext, input: EditorInput) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) throw new FlowError("validation", "Give the automation a name.");
  const settings: InstructionSettings = {
    instructions: cleanInstructions(input.instructions),
    access: cleanAccess(input.access, "standard"),
    notify: input.notify !== false,
    schedule: cleanSchedule(input.schedule),
  };
  const timezone = cleanTimezone(input.timezone, "UTC");
  const result = await saveAutomation(ctx, {
    name,
    description: "Runs an AI worker on the owner's instructions.",
    ...buildInstructionDefinition(settings, timezone),
    assumptions: ["Created on the Automations page from the owner's own instructions."],
    confidenceScore: 0.8,
    tags: ["instructions"],
    note: "Created on the Automations page",
    appearance: cleanAppearance(input.appearance),
  });
  if (!result.saved) failed(result);
  if (input.activate !== false) await setActive(ctx, result.id, true);
  return automationDetail(ctx, result.id);
}

/** Applies the page's edits: name and look always; instructions/schedule as the automation's kind allows. */
export async function updateFromEditor(ctx: AutomationContext, id: string, input: EditorInput) {
  const flow = await getFlow(ctx.db, ctx.userId, id);
  if (!flow) throw new FlowError("validation", "That automation no longer exists.");
  if (flow.status === "archived") throw new FlowError("validation", "That automation is archived.");
  const view = readEditorView(flow.definition);
  const timezone = cleanTimezone(input.timezone, flow.definition.settings.timezone);
  let definition: { nodes: unknown; connections: unknown; settings: unknown };

  if (view.kind === "instructions") {
    const settings: InstructionSettings = {
      instructions: input.instructions !== undefined ? cleanInstructions(input.instructions) : view.instructions,
      access: cleanAccess(input.access, view.access),
      notify: typeof input.notify === "boolean" ? input.notify : view.notify,
      schedule: input.schedule !== undefined ? cleanSchedule(input.schedule) : view.schedule,
    };
    definition = { ...buildInstructionDefinition(settings, timezone), settings: { ...flow.definition.settings, timezone } };
  } else {
    if (input.instructions !== undefined) throw new FlowError("validation", "This automation is built from steps; change them in chat.");
    let nodes = flow.definition.nodes;
    if (input.schedule !== undefined) {
      if (!view.scheduleEditable) throw new FlowError("validation", "This automation has no single schedule to change; change it in chat.");
      const schedule = cleanSchedule(input.schedule);
      if (!schedule) throw new FlowError("validation", "Choose how often it runs.");
      nodes = nodes.map((node) => (node.type === "trigger.schedule" && !node.settings?.disabled ? { ...node, parameters: schedule as unknown as Record<string, unknown> } : node));
    }
    definition = { nodes, connections: flow.definition.connections, settings: { ...flow.definition.settings, timezone } };
  }

  const name = typeof input.name === "string" && input.name.trim() ? input.name.trim() : undefined;
  const expectedVersion = typeof input.expectedVersion === "number" ? input.expectedVersion : undefined;
  const result = await saveAutomation(ctx, {
    id,
    name,
    ...definition,
    expectedVersion,
    note: "Edited on the Automations page",
    appearance: cleanAppearance(input.appearance),
  });
  if (!result.saved) failed(result);
  return { ...(await automationDetail(ctx, id)), pausedBecauseActionsChanged: result.pausedBecauseActionsChanged };
}

export async function automationDetail(ctx: AutomationContext, id: string) {
  const flow = await getFlow(ctx.db, ctx.userId, id);
  if (!flow) throw new FlowError("validation", "That automation no longer exists.");
  const runs = await listRuns(ctx.db, ctx.userId, { flowId: id, limit: 100 });
  const real = runs.filter((run) => run.mode !== "test");
  return {
    ...flowSummary(flow),
    timezone: flow.definition.settings.timezone,
    editor: readEditorView(flow.definition),
    steps: flow.definition.nodes.map((node) => ({ name: node.name, type: node.type })),
    runs: runs.map((run) => ({ ...runLineForPage(run), summary: runSummaryText(run) })),
    counts: {
      succeeded: real.filter((run) => run.status === "success").length,
      failed: real.filter((run) => run.status === "failed").length,
    },
  };
}

export type AutomationDetail = Awaited<ReturnType<typeof automationDetail>>;
