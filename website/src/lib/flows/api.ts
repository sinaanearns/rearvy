import { randomBytes } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { hasProAccess } from "@/lib/plans";
import {
  CONCEPTS_GUIDE,
  EXPRESSION_GUIDE,
  NODE_SETTINGS_HELP,
  categoryLabel,
  nodeDetail,
  nodeIndex,
  CATEGORY_ORDER,
} from "./catalog";
import { buildGraph, normalizeDefinition, validateDefinition, type ValidationReport } from "./graph";
import { FLOW_LIMITS, limitsForPlan } from "./limits";
import { convertN8nWorkflow } from "./n8n-import";
import { nodeRegistry } from "./nodes";
import { describeFlow } from "./outline";
import { classifyNativeTool, describeRisk } from "./policy";
import type { NodeRegistry } from "./registry";
import { FlowRunner, type RunOutcome } from "./runner";
import { describeSchedule, minimumIntervalMinutes, type ScheduleParams } from "./schedule";
import { createSecretStore, secretsAvailable, SECRET_NAME } from "./secrets";
import { createTableStore } from "./tables";
import { createToolGateway } from "./tool-gateway";
import { TEMPLATES, getTemplate } from "./templates";
import { computeScheduleState, earliestRun, scheduleNodes, triggerNodes } from "./triggers";
import {
  createFlow,
  deleteWebhookByHash,
  deleteWebhooksForFlow,
  getFlow,
  getRun,
  getVersion,
  listFlows,
  listRuns,
  listVersions,
  loadOutputs,
  nowIso,
  registerWebhook,
  listWebhooks,
  saveFlow,
  saveVersion,
} from "./store";
import { previewItems, redactSecrets, truncate } from "./json";
import {
  FlowError,
  FlowValidationError,
  type FlowAppearance,
  type FlowDefinition,
  type FlowItem,
  type FlowNodeDef,
  type FlowNodeSettings,
  type FlowRecord,
  type FlowRisk,
  type FlowRunRecord,
} from "./types";

/**
 * The operations behind Rearvy's automation tools. Everything an automation
 * can do is reachable only from here, scoped to one signed-in owner, so the
 * chat tools stay thin and the rules live in one place.
 */

export type AutomationContext = {
  db: Firestore;
  userId: string;
  chatId: string | null;
  runner: FlowRunner;
  registry: NodeRegistry;
  baseUrl: string;
  /** Resolves a tool's risk for validation; built from the live tool list on first use. */
  classify: () => Promise<(name: string) => FlowRisk | null>;
  isPro: () => Promise<boolean>;
};

export function createAutomationContext(
  db: Firestore,
  userId: string,
  chatId: string | null = null,
  overrides: Partial<AutomationContext> = {}
): AutomationContext {
  let classifier: Promise<(name: string) => FlowRisk | null> | null = null;
  let pro: Promise<boolean> | null = null;
  const ctx: AutomationContext = {
    db,
    userId,
    chatId,
    runner: new FlowRunner({ db }),
    registry: nodeRegistry,
    baseUrl: (process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || "https://rearvy.com").replace(/\/$/, ""),
    classify: () => {
      classifier ??= createToolGateway(db, userId, { chatId })
        .list()
        .then((tools) => {
          const known = new Map(tools.map((t) => [t.name, t.risk] as const));
          return (name: string) => known.get(name) ?? classifyNativeTool(name);
        })
        .catch(() => (name: string) => classifyNativeTool(name));
      return classifier;
    },
    isPro: () => {
      pro ??= db
        .collection(COLLECTIONS.PROFILES)
        .doc(userId)
        .get()
        .then((snapshot) => hasProAccess(snapshot.data()?.plan))
        .catch(() => false);
      return pro;
    },
    ...overrides,
  };
  return ctx;
}

// ------------------------------------------------------------- validation

async function validate(ctx: AutomationContext, input: unknown): Promise<ValidationReport> {
  return validateDefinition(input, { registry: ctx.registry, classifyTool: await ctx.classify() });
}

function effectKeys(definition: FlowDefinition, report: ValidationReport): Set<string> {
  const keys = new Set<string>();
  for (const { node, risk } of report.sideEffects) {
    const def = definition.nodes.find((n) => n.name === node);
    if (!def) continue;
    const detail = def.type === "app.tool" ? def.parameters.tool : def.type === "app.http" ? def.parameters.method : def.type === "storage.table" ? def.parameters.operation : def.type === "storage.variable" ? def.parameters.operation : "";
    keys.add(`${def.type}:${String(detail ?? "")}:${risk}`);
  }
  return keys;
}

function describeEffects(definition: FlowDefinition, report: ValidationReport): string[] {
  const lines: string[] = [];
  for (const { node, risk } of report.sideEffects) {
    const def = definition.nodes.find((n) => n.name === node);
    if (!def) continue;
    let what = def.type;
    if (def.type === "app.tool") what = `calls ${String(def.parameters.tool)}`;
    else if (def.type === "app.http") what = `sends an HTTP ${String(def.parameters.method ?? "GET")} request to ${truncate(String(def.parameters.url ?? ""), 80)}`;
    else if (def.type === "storage.table") what = `${String(def.parameters.operation)} on data table "${String(def.parameters.table)}"`;
    else if (def.type === "storage.variable") what = `${String(def.parameters.operation)} on variable "${String(def.parameters.name)}"`;
    else if (def.type === "ai.agent") what = def.parameters.access === "full" ? "runs an AI worker that may send emails and messages and post through your connected apps" : "runs an AI worker that may create calendar events, notes, files and memories";
    else if (def.type === "core.sub_flow") what = "runs another automation";
    else if (def.type === "data.dedupe") what = "remembers which items it has already seen";
    lines.push(`"${node}" ${what} (${describeRisk(risk)})`);
  }
  for (const def of definition.nodes) {
    if (def.type === "app.notify") lines.push(`"${def.name}" posts a message in your Rearvy chat`);
    if (def.type === "ai.agent" && def.parameters.access !== "routine") lines.push(`"${def.name}" runs an AI worker that researches and prepares drafts (nothing is sent or changed)`);
    if (def.type === "ai.generate" || def.type === "ai.extract" || def.type === "ai.classify" || def.type === "ai.summarize" || def.type === "ai.sentiment" || def.type === "ai.presentation") {
      lines.push(`"${def.name}" asks an AI model to analyze data (read-only)`);
    }
  }
  return lines;
}

function triggerSummary(definition: FlowDefinition): string[] {
  return triggerNodes(definition).map((t) => {
    if (t.type === "trigger.schedule") return `${t.name}: ${describeSchedule(t.parameters as unknown as ScheduleParams, definition.settings.timezone)}`;
    if (t.type === "trigger.webhook") return `${t.name}: when something calls its private webhook URL`;
    if (t.type === "trigger.manual") return `${t.name}: when you ask me to run it`;
    if (t.type === "trigger.sub_flow") return `${t.name}: when another automation calls it`;
    return `${t.name}: when another automation fails`;
  });
}

function cleanText(value: unknown, max: number, fallback = ""): string {
  return typeof value === "string" ? value.trim().slice(0, max) : fallback;
}

function cleanTags(value: unknown): string[] {
  return Array.isArray(value)
    ? Array.from(new Set(value.filter((t): t is string => typeof t === "string").map((t) => t.trim().toLowerCase().slice(0, 30)).filter(Boolean))).slice(0, 8)
    : [];
}

function cleanAssumptions(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((a): a is string => typeof a === "string").map((a) => a.trim().slice(0, 300)).filter(Boolean).slice(0, 10) : [];
}

function cleanConfidence(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), 1) : 0.5;
}

// ---------------------------------------------------------------- queries

async function loadOwned(ctx: AutomationContext, id: string): Promise<FlowRecord> {
  const flow = await getFlow(ctx.db, ctx.userId, id);
  if (!flow) throw new FlowError("validation", `There is no automation with id '${id}'. Use listAutomations to see yours.`);
  return flow;
}

export function flowSummary(flow: FlowRecord) {
  const triggers = triggerSummary(flow.definition);
  return {
    id: flow.id,
    name: flow.name,
    description: flow.description,
    status: flow.status,
    version: flow.version,
    triggers,
    steps: flow.definition.nodes.length,
    nextRunAt: flow.status === "active" ? flow.next_run_at : null,
    lastRunAt: flow.last_run_at,
    lastRunStatus: flow.last_run_status,
    runs: flow.run_count,
    consecutiveFailures: flow.consecutive_failures,
    tags: flow.tags,
    appearance: flow.appearance ?? { icon: null, color: null },
    updatedAt: flow.updated_at,
  };
}

export async function listAutomations(ctx: AutomationContext, options: { status?: string; includeArchived?: boolean } = {}) {
  const flows = await listFlows(ctx.db, ctx.userId, { includeArchived: options.includeArchived });
  const filtered = options.status ? flows.filter((f) => f.status === options.status) : flows;
  const limits = limitsForPlan(await ctx.isPro());
  return {
    count: filtered.length,
    automations: filtered.map((f) => flowSummary(f)),
    activeCount: flows.filter((f) => f.status === "active").length,
    limits: { activeAutomations: limits.activeFlows, totalAutomations: limits.totalFlows, runsPerDay: limits.runsPerDay },
  };
}

export async function getAutomation(ctx: AutomationContext, id: string, options: { includeDefinition?: boolean; recentRuns?: number } = {}) {
  const flow = await loadOwned(ctx, id);
  const report = await validate(ctx, flow.definition);
  const outline = describeFlow(flow.definition, ctx.registry);
  const [webhooks, runs, versions] = await Promise.all([
    listWebhooks(ctx.db, ctx.userId, flow.id),
    listRuns(ctx.db, ctx.userId, { flowId: flow.id, limit: options.recentRuns ?? 5 }),
    listVersions(ctx.db, ctx.userId, flow.id),
  ]);
  return {
    ...flowSummary(flow),
    assumptions: flow.assumptions,
    confidenceScore: flow.confidence_score,
    outline: outline.steps,
    diagram: outline.mermaid,
    settings: flow.definition.settings,
    whatItDoes: describeEffects(flow.definition, report),
    validation: { ok: report.ok, errors: report.errors, warnings: report.warnings },
    webhooks: webhooks.map((w) => ({ node: w.node, createdAt: w.createdAt, urlShown: "once, when it was created — use rotateWebhook for a new one" })),
    recentRuns: runs.map((r) => runLine(r)),
    versions: versions.slice(0, 10),
    ...(options.includeDefinition ? { definition: { nodes: flow.definition.nodes, connections: flow.definition.connections, settings: flow.definition.settings } } : {}),
  };
}

function runLine(run: FlowRunRecord) {
  return {
    runId: run.id,
    status: run.status,
    mode: run.mode,
    startedAt: run.started_at ?? run.created_at,
    finishedAt: run.finished_at,
    error: run.error ? `${run.error.node ? `${run.error.node}: ` : ""}${run.error.message}` : null,
    waitingAt: run.waiting.map((w) => `${w.node} (${w.kind})`),
  };
}

// ------------------------------------------------------------ save / edit

export type SaveInput = {
  id?: string;
  name?: string;
  description?: string;
  nodes: unknown;
  connections?: unknown;
  settings?: unknown;
  assumptions?: unknown;
  confidenceScore?: unknown;
  tags?: unknown;
  expectedVersion?: number;
  note?: string;
  originChatId?: string | null;
  appearance?: FlowAppearance;
};

export type SaveResult =
  | { saved: false; errors: string[]; warnings: string[] }
  | {
      saved: true;
      id: string;
      version: number;
      status: FlowRecord["status"];
      created: boolean;
      pausedBecauseActionsChanged: boolean;
      warnings: string[];
      summary: ReturnType<typeof flowSummary>;
      outline: string[];
      diagram: string;
      whatItDoes: string[];
      next: string;
    };

export async function saveAutomation(ctx: AutomationContext, input: SaveInput): Promise<SaveResult> {
  const report = await validate(ctx, { nodes: input.nodes, connections: input.connections ?? [], settings: input.settings ?? {} });
  if (!report.ok || !report.definition) return { saved: false, errors: report.errors, warnings: report.warnings };
  const definition = report.definition;
  const limits = limitsForPlan(await ctx.isPro());
  const name = cleanText(input.name, 100);
  const now = nowIso();

  if (!input.id) {
    if (!name) return { saved: false, errors: ["A new automation needs a name."], warnings: [] };
    const existing = await listFlows(ctx.db, ctx.userId, {});
    if (existing.length >= limits.totalFlows) {
      return { saved: false, errors: [`You already have ${existing.length} automations, which is the limit on your plan (${limits.totalFlows}). Archive one you no longer need.`], warnings: [] };
    }
    const flow = await createFlow(ctx.db, {
      userId: ctx.userId,
      name,
      description: cleanText(input.description, 500),
      definition,
      assumptions: cleanAssumptions(input.assumptions),
      confidenceScore: cleanConfidence(input.confidenceScore),
      tags: cleanTags(input.tags),
      originChatId: input.originChatId ?? ctx.chatId,
      appearance: input.appearance,
    });
    await saveVersion(ctx.db, flow, input.note ?? "Created");
    return saved(ctx, flow, report, true, false);
  }

  const current = await loadOwned(ctx, input.id);
  if (current.status === "archived") return { saved: false, errors: ["That automation is archived. Create a new one instead."], warnings: [] };
  if (input.expectedVersion !== undefined && input.expectedVersion !== current.version) {
    return { saved: false, errors: [`The automation is now at version ${current.version}, not ${input.expectedVersion}. Fetch it again with getAutomation and re-apply your change.`], warnings: [] };
  }
  const previousReport = await validate(ctx, current.definition);
  const before = effectKeys(current.definition, previousReport);
  const after = effectKeys(definition, report);
  const newEffects = [...after].filter((key) => !before.has(key));

  let next: FlowRecord = {
    ...current,
    name: name || current.name,
    description: input.description !== undefined ? cleanText(input.description, 500) : current.description,
    definition,
    version: current.version + 1,
    assumptions: input.assumptions !== undefined ? cleanAssumptions(input.assumptions) : current.assumptions,
    confidence_score: input.confidenceScore !== undefined ? cleanConfidence(input.confidenceScore) : current.confidence_score,
    tags: input.tags !== undefined ? cleanTags(input.tags) : current.tags,
    appearance: input.appearance ?? current.appearance,
  };
  let paused = false;
  if (current.status === "active") {
    if (newEffects.length > 0) {
      // New actions need a new yes from the owner.
      next = { ...next, status: "paused", next_run_at: null, schedule_state: {} };
      paused = true;
    } else {
      const state = computeScheduleState(definition, new Date());
      next = { ...next, schedule_state: state, next_run_at: earliestRun(state) };
    }
  }
  const savedFlow = await saveFlow(ctx.db, next, { expectedVersion: current.version });
  await saveVersion(ctx.db, savedFlow, input.note ?? "Edited");
  if (current.status === "active" && !paused) await reconcileWebhooks(ctx, savedFlow, false);
  return saved(ctx, savedFlow, report, false, paused);
}

function saved(ctx: AutomationContext, flow: FlowRecord, report: ValidationReport, created: boolean, paused: boolean): SaveResult {
  const outline = describeFlow(flow.definition, ctx.registry);
  return {
    saved: true,
    id: flow.id,
    version: flow.version,
    status: flow.status,
    created,
    pausedBecauseActionsChanged: paused,
    warnings: report.warnings,
    summary: flowSummary(flow),
    outline: outline.steps,
    diagram: outline.mermaid,
    whatItDoes: describeEffects(flow.definition, report),
    next: paused
      ? "This change added new actions, so the automation was paused. Show the owner the new actions and activate it again with setAutomationActive once they agree."
      : flow.status === "active"
        ? "The change is live. Run testAutomation if you want to see it work."
        : "Saved as a draft. Run testAutomation to try it safely (nothing is sent or changed), then ask the owner before activating it with setAutomationActive.",
  };
}

export type PatchOperation =
  | { op: "addNode"; node: { name: string; type: string; parameters?: Record<string, unknown>; settings?: FlowNodeSettings } }
  | { op: "updateNode"; name: string; parameters?: Record<string, unknown>; replaceParameters?: boolean; settings?: FlowNodeSettings; newName?: string }
  | { op: "removeNode"; name: string }
  | { op: "connect"; from: string; to: string; output?: string; input?: number }
  | { op: "disconnect"; from: string; to: string; output?: string }
  | { op: "setSettings"; settings: Record<string, unknown> };

export function applyPatch(definition: FlowDefinition, operations: PatchOperation[]): { definition: unknown; errors: string[] } {
  const nodes: FlowNodeDef[] = structuredClone(definition.nodes);
  let connections = structuredClone(definition.connections);
  let settings: Record<string, unknown> = { ...definition.settings };
  const errors: string[] = [];
  const find = (name: string) => nodes.find((n) => n.name === name);

  operations.forEach((operation, index) => {
    const at = `operation ${index + 1} (${operation.op})`;
    switch (operation.op) {
      case "addNode":
        if (find(operation.node.name)) errors.push(`${at}: a node named '${operation.node.name}' already exists.`);
        else nodes.push({ name: operation.node.name, type: operation.node.type, parameters: operation.node.parameters ?? {}, ...(operation.node.settings ? { settings: operation.node.settings } : {}) });
        break;
      case "updateNode": {
        const node = find(operation.name);
        if (!node) { errors.push(`${at}: there is no node named '${operation.name}'.`); break; }
        if (operation.parameters) node.parameters = operation.replaceParameters ? operation.parameters : { ...node.parameters, ...operation.parameters };
        if (operation.settings) node.settings = { ...(node.settings ?? {}), ...operation.settings };
        if (operation.newName && operation.newName !== node.name) {
          if (find(operation.newName)) { errors.push(`${at}: '${operation.newName}' is already used.`); break; }
          const old = node.name;
          node.name = operation.newName;
          connections = connections.map((c) => ({ ...c, from: c.from === old ? operation.newName as string : c.from, to: c.to === old ? operation.newName as string : c.to }));
        }
        break;
      }
      case "removeNode":
        if (!find(operation.name)) { errors.push(`${at}: there is no node named '${operation.name}'.`); break; }
        nodes.splice(nodes.findIndex((n) => n.name === operation.name), 1);
        connections = connections.filter((c) => c.from !== operation.name && c.to !== operation.name);
        break;
      case "connect":
        connections.push({ from: operation.from, to: operation.to, ...(operation.output ? { output: operation.output } : {}), ...(operation.input !== undefined ? { input: operation.input } : {}) });
        break;
      case "disconnect": {
        const before = connections.length;
        connections = connections.filter((c) => !(c.from === operation.from && c.to === operation.to && (!operation.output || c.output === operation.output)));
        if (connections.length === before) errors.push(`${at}: there is no connection from '${operation.from}' to '${operation.to}'.`);
        break;
      }
      case "setSettings":
        settings = { ...settings, ...operation.settings };
        break;
    }
  });
  return { definition: { nodes, connections, settings }, errors };
}

export async function editAutomation(
  ctx: AutomationContext,
  input: { id: string; operations: PatchOperation[]; name?: string; description?: string; tags?: unknown; assumptions?: unknown; expectedVersion?: number; note?: string }
): Promise<SaveResult> {
  const flow = await loadOwned(ctx, input.id);
  const patched = applyPatch(flow.definition, input.operations);
  if (patched.errors.length > 0) return { saved: false, errors: patched.errors, warnings: [] };
  const normalized = patched.definition as { nodes: unknown; connections: unknown; settings: unknown };
  return saveAutomation(ctx, {
    id: input.id,
    name: input.name,
    description: input.description,
    nodes: normalized.nodes,
    connections: normalized.connections,
    settings: normalized.settings,
    tags: input.tags,
    assumptions: input.assumptions,
    expectedVersion: input.expectedVersion,
    note: input.note ?? `Edited: ${input.operations.map((o) => o.op).join(", ")}`.slice(0, 120),
  });
}

export async function restoreVersion(ctx: AutomationContext, id: string, version: number): Promise<SaveResult> {
  const old = await getVersion(ctx.db, ctx.userId, id, version);
  if (!old || !old.definition) return { saved: false, errors: [`Version ${version} of that automation is not available.`], warnings: [] };
  return saveAutomation(ctx, { id, nodes: old.definition.nodes, connections: old.definition.connections, settings: old.definition.settings, note: `Restored version ${version}` });
}

// ---------------------------------------------------------- activation

function newToken() {
  return randomBytes(24).toString("base64url");
}

async function reconcileWebhooks(ctx: AutomationContext, flow: FlowRecord, activate: boolean): Promise<Array<{ node: string; url: string }>> {
  const wanted = flow.definition.nodes.filter((n) => n.type === "trigger.webhook").map((n) => n.name);
  const existing = await listWebhooks(ctx.db, ctx.userId, flow.id);
  const created: Array<{ node: string; url: string }> = [];
  for (const hook of existing) if (!wanted.includes(hook.node)) await deleteWebhookByHash(ctx.db, hook.hash);
  if (!activate) return created;
  for (const node of wanted) {
    if (existing.some((h) => h.node === node)) continue;
    const token = newToken();
    await registerWebhook(ctx.db, { userId: ctx.userId, flowId: flow.id, node, token });
    created.push({ node, url: `${ctx.baseUrl}/api/flows/hooks/${token}` });
  }
  return created;
}

export async function rotateWebhook(ctx: AutomationContext, id: string, node: string) {
  const flow = await loadOwned(ctx, id);
  if (!flow.definition.nodes.some((n) => n.name === node && n.type === "trigger.webhook")) {
    throw new FlowError("validation", `'${node}' is not a webhook trigger in this automation.`);
  }
  for (const hook of await listWebhooks(ctx.db, ctx.userId, flow.id)) if (hook.node === node) await deleteWebhookByHash(ctx.db, hook.hash);
  const token = newToken();
  await registerWebhook(ctx.db, { userId: ctx.userId, flowId: flow.id, node, token });
  return { node, url: `${ctx.baseUrl}/api/flows/hooks/${token}`, note: "The old URL no longer works. This URL is shown only now; share it only with the system that should call it." };
}

export async function setActive(ctx: AutomationContext, id: string, active: boolean) {
  const flow = await loadOwned(ctx, id);
  if (flow.status === "archived") throw new FlowError("validation", "That automation is archived.");

  if (!active) {
    const next = await saveFlow(ctx.db, { ...flow, status: "paused", next_run_at: null, schedule_state: {} });
    return { id, status: next.status, message: `"${next.name}" is paused. It will not run on its own until you activate it again.`, webhookUrls: [] as Array<{ node: string; url: string }> };
  }

  const report = await validate(ctx, flow.definition);
  if (!report.ok || !report.definition) {
    throw new FlowValidationError(report.errors);
  }
  const limits = limitsForPlan(await ctx.isPro());
  const all = await listFlows(ctx.db, ctx.userId, {});
  const activeOthers = all.filter((f) => f.status === "active" && f.id !== flow.id).length;
  if (activeOthers >= limits.activeFlows) {
    throw new FlowError("limit", `You already have ${activeOthers} active automations, the limit on your plan (${limits.activeFlows}). Pause one first.`);
  }
  for (const node of scheduleNodes(report.definition)) {
    const every = minimumIntervalMinutes(node.parameters as unknown as ScheduleParams, report.definition.settings.timezone);
    if (every < limits.minScheduleMinutes) {
      throw new FlowError("limit", `'${node.name}' would run every ${Math.round(every)} minutes; your plan allows a minimum of ${limits.minScheduleMinutes} minutes between runs.`);
    }
  }
  const state = computeScheduleState(report.definition, new Date());
  const next = await saveFlow(ctx.db, {
    ...flow,
    status: "active",
    activated_at: nowIso(),
    schedule_state: state,
    next_run_at: earliestRun(state),
    consecutive_failures: 0,
  });
  const webhookUrls = await reconcileWebhooks(ctx, next, true);
  const triggers = triggerSummary(next.definition);
  return {
    id,
    status: next.status,
    message: `"${next.name}" is active.`,
    triggers,
    nextRunAt: next.next_run_at,
    webhookUrls,
    whatItDoes: describeEffects(next.definition, report),
    note: webhookUrls.length > 0 ? "Webhook URLs are shown only now. Tell the owner to copy them; rotateWebhook issues a new one." : undefined,
  };
}

export async function archiveAutomation(ctx: AutomationContext, id: string) {
  const flow = await loadOwned(ctx, id);
  for (const status of ["waiting", "queued"] as const) {
    for (const run of await listRuns(ctx.db, ctx.userId, { flowId: id, status, limit: 50 })) await ctx.runner.cancel(ctx.userId, run.id);
  }
  await deleteWebhooksForFlow(ctx.db, id);
  await saveFlow(ctx.db, { ...flow, status: "archived", next_run_at: null, schedule_state: {} });
  return { id, status: "archived" as const, message: `"${flow.name}" is archived. Its run history and data tables are kept.` };
}

// ------------------------------------------------------------- running

export type RunSummary = ReturnType<typeof summarizeOutcome>;

export function summarizeOutcome(outcome: RunOutcome, definition: FlowDefinition | null, dryRun: boolean) {
  const run = outcome.run;
  const order = definition?.nodes.map((n) => n.name) ?? Object.keys(run.nodes);
  const steps = order
    .filter((name) => run.nodes[name] && run.nodes[name].status !== "pending")
    .map((name) => {
      const n = run.nodes[name];
      return {
        node: name,
        status: n.status,
        itemsIn: n.input_count,
        itemsOut: n.output_counts,
        note: n.note,
        error: n.error,
        simulated: n.simulated,
        ms: n.duration_ms,
      };
    });
  const waiting = run.waiting.map((w) => ({ node: w.node, kind: w.kind, prompt: w.prompt, preview: w.preview, expiresAt: w.expires_at, resumeAt: w.resume_at }));
  let next: string;
  if (run.status === "waiting" && run.waiting.some((w) => w.kind === "approval")) {
    next = "The run is paused for the owner's decision. Show them the prompt and preview, and ask whether to approve or reject. When they answer, call resolveAutomationApproval with this runId and node.";
  } else if (run.status === "waiting") {
    next = "The run is waiting and will continue by itself at the resume time.";
  } else if (run.status === "queued") {
    next = "The run ran out of time for this request and will be finished by the background scheduler. Check automationRuns later.";
  } else if (run.status === "failed") {
    next = "Tell the owner what failed and why. If it is fixable, edit the automation or the data, then offer automationRuns action=retry to continue from the failed step.";
  } else if (dryRun) {
    next = "This was a safe test: reads really ran, everything else was only described. Report what each step did and what would happen for real.";
  } else {
    next = "Report the outcome to the owner.";
  }
  return {
    runId: run.id,
    automationId: run.flow_id,
    automation: run.flow_name,
    status: run.status,
    mode: run.mode,
    test: dryRun,
    startedAt: run.started_at ?? run.created_at,
    finishedAt: run.finished_at,
    steps,
    result: {
      fromSteps: outcome.resultNodes,
      sample: previewItems(outcome.resultItems, 5),
      itemCount: outcome.resultItems.length,
    },
    error: run.error,
    waiting,
    next,
  };
}

function inputItems(input: unknown): FlowItem[] {
  if (input === undefined || input === null) return [];
  if (Array.isArray(input)) {
    return input.slice(0, 100).map((entry) => ({ json: entry && typeof entry === "object" && !Array.isArray(entry) ? (entry as Record<string, unknown>) : { value: entry } }));
  }
  return [{ json: typeof input === "object" ? (input as Record<string, unknown>) : { value: input } }];
}

export async function testAutomation(ctx: AutomationContext, id: string, options: { input?: unknown; trigger?: string } = {}) {
  const flow = await loadOwned(ctx, id);
  const outcome = await ctx.runner.start({
    flow,
    mode: "test",
    triggerNode: options.trigger,
    items: inputItems(options.input),
    originChatId: ctx.chatId,
    budgetMs: FLOW_LIMITS.chatInvocationBudgetMs,
    notify: false,
  });
  return summarizeOutcome(outcome, flow.definition, true);
}

export async function runAutomation(ctx: AutomationContext, id: string, options: { input?: unknown; trigger?: string } = {}) {
  const flow = await loadOwned(ctx, id);
  const outcome = await ctx.runner.start({
    flow,
    mode: "manual",
    triggerNode: options.trigger,
    items: inputItems(options.input),
    originChatId: ctx.chatId,
    budgetMs: FLOW_LIMITS.chatInvocationBudgetMs,
    notify: false,
  });
  return summarizeOutcome(outcome, flow.definition, false);
}

/** Whether running this automation for real would change anything. Used to ask for a yes first. */
export async function runNeedsApproval(ctx: AutomationContext, id: string): Promise<boolean> {
  const flow = await getFlow(ctx.db, ctx.userId, id);
  if (!flow) return false;
  const report = await validate(ctx, flow.definition);
  return report.sideEffects.length > 0;
}

export async function getRuns(
  ctx: AutomationContext,
  options: { runId?: string; automationId?: string; status?: FlowRunRecord["status"]; limit?: number; node?: string }
) {
  if (options.runId) {
    const found = await getRun(ctx.db, ctx.userId, options.runId);
    if (!found) throw new FlowError("validation", `There is no run '${options.runId}'.`);
    const summary = summarizeOutcome({ run: found.run, resultItems: [], resultNodes: [], created: false }, found.extras.definition, found.extras.dryRun);
    let output: unknown;
    if (options.node) {
      const outputs = await loadOutputs(ctx.db, options.runId);
      const node = outputs[options.node];
      output = node
        ? Object.fromEntries(Object.entries(node).map(([port, items]) => [port, { count: items.length, sample: items.slice(0, 5).map((i) => redactSecrets(i.json)) }]))
        : `No stored output for '${options.node}' (it may not have run, or it was skipped).`;
    }
    return { ...summary, resultPreview: found.run.result_preview, counters: found.run.counters, ...(options.node ? { nodeOutput: output } : {}) };
  }
  const runs = await listRuns(ctx.db, ctx.userId, { flowId: options.automationId, status: options.status, limit: Math.min(options.limit ?? 10, 30) });
  return { count: runs.length, runs: runs.map((r) => ({ ...runLine(r), automation: r.flow_name, automationId: r.flow_id })) };
}

export async function resolveApproval(ctx: AutomationContext, input: { runId: string; node?: string; decision: "approved" | "rejected"; note?: string }) {
  const found = await getRun(ctx.db, ctx.userId, input.runId);
  if (!found) throw new FlowError("validation", `There is no run '${input.runId}'.`);
  const waits = found.run.waiting.filter((w) => w.kind === "approval");
  const node = input.node ?? (waits.length === 1 ? waits[0].node : undefined);
  if (!node) {
    throw new FlowError("validation", waits.length === 0 ? `Run ${input.runId} is not waiting for an approval.` : `Run ${input.runId} is waiting at several approvals (${waits.map((w) => w.node).join(", ")}); say which one.`);
  }
  const outcome = await ctx.runner.decideApproval({ userId: ctx.userId, runId: input.runId, node, decision: input.decision, note: input.note, budgetMs: FLOW_LIMITS.chatInvocationBudgetMs });
  return summarizeOutcome(outcome, found.extras.definition, found.extras.dryRun);
}

export async function pendingApprovals(ctx: AutomationContext) {
  const runs = await listRuns(ctx.db, ctx.userId, { status: "waiting", limit: 30 });
  return runs.flatMap((run) =>
    run.waiting.filter((w) => w.kind === "approval").map((w) => ({ runId: run.id, automation: run.flow_name, node: w.node, prompt: w.prompt, preview: w.preview, expiresAt: w.expires_at }))
  );
}

export async function retryRun(ctx: AutomationContext, runId: string) {
  const found = await getRun(ctx.db, ctx.userId, runId);
  const outcome = await ctx.runner.retry({ userId: ctx.userId, runId, budgetMs: FLOW_LIMITS.chatInvocationBudgetMs });
  return summarizeOutcome(outcome, found?.extras.definition ?? null, found?.extras.dryRun ?? false);
}

export async function cancelRun(ctx: AutomationContext, runId: string) {
  const run = await ctx.runner.cancel(ctx.userId, runId);
  if (!run) throw new FlowError("validation", `There is no run '${runId}'.`);
  return { runId, status: run.status, message: run.status === "canceled" ? "The run was stopped." : `The run had already ${run.status}.` };
}

// ------------------------------------------------------ secrets and data

export async function manageSecrets(ctx: AutomationContext, input: { action: "list" | "set" | "delete"; name?: string; value?: string }) {
  const store = createSecretStore(ctx.db, ctx.userId);
  if (input.action === "list") {
    return { available: secretsAvailable(), secrets: await store.list(), note: "Values are never shown. Reference one in an HTTP request or crypto step as {{ $secrets.NAME }}." };
  }
  if (!input.name || !SECRET_NAME.test(input.name)) throw new FlowError("validation", "Give the secret a name like STRIPE_API_KEY (letters, numbers, underscores).");
  if (input.action === "delete") {
    return { deleted: await store.remove(input.name), name: input.name };
  }
  if (!input.value) throw new FlowError("validation", "A value is required.");
  const { created } = await store.set(input.name, input.value);
  return {
    stored: true,
    created,
    name: input.name,
    use: `{{ $secrets.${input.name} }}`,
    note: "Stored encrypted. Do not repeat the value in chat; suggest the owner delete the message that contained it.",
  };
}

export async function manageTables(
  ctx: AutomationContext,
  input: { action: "list" | "rows" | "count" | "upsert" | "delete_rows"; table?: string; filter?: Record<string, unknown>; key?: string; data?: Record<string, unknown>; limit?: number }
) {
  const store = createTableStore(ctx.db, ctx.userId);
  if (input.action === "list") return { tables: await store.list() };
  if (!input.table) throw new FlowError("validation", "A table name is required.");
  const filter = input.filter ?? {};
  if (input.action === "rows") {
    const rows = await store.find(input.table, filter, { limit: Math.min(input.limit ?? 20, 100) });
    return { table: input.table, count: rows.length, rows: rows.map((r) => ({ key: r.key, ...r.data, createdAt: r.createdAt })) };
  }
  if (input.action === "count") return { table: input.table, count: await store.count(input.table, filter) };
  if (input.action === "upsert") {
    if (!input.key || !input.data) throw new FlowError("validation", "upsert needs a key and data.");
    const { row, created } = await store.upsert(input.table, input.key, input.data);
    return { table: input.table, created, key: row.key, data: row.data };
  }
  return { table: input.table, deleted: await store.remove(input.table, filter, { limit: Math.min(input.limit ?? 100, 1000) }) };
}

// ------------------------------------------------- templates and import

export async function useTemplate(ctx: AutomationContext, input: { templateId: string; values?: Record<string, unknown>; name?: string; save?: boolean; appearance?: FlowAppearance }) {
  const template = getTemplate(input.templateId);
  if (!template) throw new FlowError("validation", `There is no template '${input.templateId}'. Ask the catalog for the list.`);
  const defaults = Object.fromEntries(template.inputs.map((i) => [i.name, i.default]));
  const built = template.build({ ...defaults, ...(input.values ?? {}) });
  if (input.save === false) {
    const report = await validate(ctx, { nodes: built.nodes, connections: built.connections, settings: built.settings });
    return { saved: false as const, errors: report.errors, warnings: report.warnings, template: built };
  }
  return saveAutomation(ctx, {
    name: input.name ?? built.name,
    description: built.description,
    nodes: built.nodes,
    connections: built.connections,
    settings: built.settings,
    assumptions: built.assumptions,
    confidenceScore: 0.9,
    tags: built.tags,
    note: `From template ${template.id}`,
    appearance: input.appearance,
  });
}

export async function importN8n(ctx: AutomationContext, input: { workflow: unknown; save?: boolean; name?: string }) {
  let workflow = input.workflow;
  if (typeof workflow === "string") {
    try { workflow = JSON.parse(workflow); } catch { throw new FlowError("validation", "That text is not valid JSON. Paste the n8n workflow export exactly as downloaded."); }
  }
  const converted = convertN8nWorkflow(workflow);
  if ("error" in converted) throw new FlowError("validation", converted.error);
  const report = await validate(ctx, { nodes: converted.nodes, connections: converted.connections, settings: converted.settings });
  const base = {
    conversion: converted.report,
    validation: { ok: report.ok, errors: report.errors, warnings: report.warnings },
  };
  if (input.save === false || !report.ok) {
    return { ...base, saved: false as const, definition: { nodes: converted.nodes, connections: converted.connections, settings: converted.settings }, next: report.ok ? "Call importAutomation again with save=true to keep it, or edit it first." : "Fix the validation errors (use editAutomation after saving is not possible yet, so resubmit with saveAutomation) and save." };
  }
  const result = await saveAutomation(ctx, {
    name: input.name ?? converted.name,
    description: `Imported from n8n (${converted.report.converted}/${converted.report.total} steps converted).`,
    nodes: converted.nodes,
    connections: converted.connections,
    settings: converted.settings,
    assumptions: [
      "Converted from an n8n export; check each step.",
      ...(converted.report.unsupported.length > 0 ? [`${converted.report.unsupported.length} step(s) could not be converted and will stop the run until replaced.`] : []),
    ],
    confidenceScore: converted.report.unsupported.length === 0 ? 0.7 : 0.4,
    tags: ["imported"],
    note: "Imported from n8n",
  });
  return { ...base, ...result };
}

// ---------------------------------------------------------------- catalog

export async function catalog(
  ctx: AutomationContext,
  input: { topic?: "overview" | "node" | "expressions" | "tools" | "templates" | "limits"; node?: string; category?: string; search?: string; templateId?: string }
) {
  const topic = input.topic ?? "overview";
  if (topic === "node") {
    if (!input.node) throw new FlowError("validation", "Say which node type, e.g. node: \"app.http\".");
    const detail = nodeDetail(ctx.registry, input.node);
    if (!detail) {
      const near = ctx.registry.list().map((t) => t.type).filter((t) => t.includes(input.node!.split(".").pop() ?? "")).slice(0, 5);
      throw new FlowError("validation", `Unknown node type '${input.node}'.${near.length ? ` Similar: ${near.join(", ")}.` : ""}`);
    }
    return detail;
  }
  if (topic === "expressions") return { guide: EXPRESSION_GUIDE };
  if (topic === "limits") {
    const limits = limitsForPlan(await ctx.isPro());
    return {
      plan: limits,
      perRun: { nodes: FLOW_LIMITS.maxNodes, itemsPerNode: FLOW_LIMITS.maxItemsPerNode, httpCalls: FLOW_LIMITS.maxHttpCalls, toolCalls: FLOW_LIMITS.maxToolCalls, aiCalls: FLOW_LIMITS.maxAiCalls, nodeExecutions: FLOW_LIMITS.maxNodeExecutions, subFlowDepth: FLOW_LIMITS.maxSubFlowDepth },
      nodeSettings: NODE_SETTINGS_HELP,
    };
  }
  if (topic === "tools") {
    const tools = await createToolGateway(ctx.db, ctx.userId, { chatId: ctx.chatId }).list();
    const needle = input.search?.toLowerCase();
    const matching = needle ? tools.filter((t) => t.name.toLowerCase().includes(needle) || t.description.toLowerCase().includes(needle)) : tools;
    return {
      count: matching.length,
      note: "Use these names in app.tool nodes. 'publish' tools must sit behind a core.approval node.",
      tools: matching.slice(0, 80).map((t) => ({ name: t.name, safety: t.risk, does: truncate(t.description, 160) })),
    };
  }
  if (topic === "templates") {
    if (input.templateId) {
      const t = getTemplate(input.templateId);
      if (!t) throw new FlowError("validation", `There is no template '${input.templateId}'.`);
      return { id: t.id, name: t.name, summary: t.summary, requires: t.requires, inputs: t.inputs };
    }
    return { templates: TEMPLATES.map((t) => ({ id: t.id, name: t.name, summary: t.summary, requires: t.requires, inputs: t.inputs.map((i) => i.name) })) };
  }
  const index = nodeIndex(ctx.registry);
  const categories = CATEGORY_ORDER.filter((c) => !input.category || c === input.category);
  return {
    guide: CONCEPTS_GUIDE,
    nodeTypes: Object.fromEntries(
      categories.map((c) => [
        categoryLabel(c),
        index[c]
          .filter((n) => !input.search || `${n.type} ${n.label} ${n.summary}`.toLowerCase().includes(input.search.toLowerCase()))
          .map((n) => `${n.type} — ${n.summary}${n.outputs.length > 1 ? ` [outputs: ${n.outputs.join(", ")}]` : ""}`),
      ])
    ),
    more: "Call this again with topic=node and node=<type> for exact parameters, topic=expressions for the expression guide, topic=tools for callable Rearvy tools, topic=templates for ready-made automations.",
  };
}

export { normalizeDefinition, buildGraph };
