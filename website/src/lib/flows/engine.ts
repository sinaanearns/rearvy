import { buildGraph, computeGuarded } from "./graph";
import {
  ExpressionError,
  Namespace,
  collectExpressions,
  createExpressionHelpers,
  resolveValue,
  trustFunction,
  type ExprScope,
} from "./expr";
import { isPlainObject, sizeOf, toJsonValue, truncate } from "./json";
import { FLOW_LIMITS } from "./limits";
import type { NodeContext, NodeOutcome, ResumeInput, RunInfo } from "./node-types";
import { validateParams } from "./params";
import type { NodeRegistry } from "./registry";
import type { FlowServices } from "./services-types";
import {
  FlowError,
  type FlowCounters,
  type FlowDefinition,
  type FlowItem,
  type FlowNodeDef,
  type NodeRunSummary,
  type PendingWait,
} from "./types";

export type EngineCheckpoint = {
  nodes: Record<string, NodeRunSummary>;
  outputs: Record<string, Record<string, FlowItem[]>>;
  waiting: PendingWait[];
  counters: FlowCounters;
};

export type EngineHooks = {
  /**
   * Called after each node settles. Persisting here means a crash loses at
   * most the node that was in flight.
   */
  onNodeSettled?(
    name: string,
    summary: NodeRunSummary,
    outputs: Record<string, FlowItem[]> | null,
    checkpoint: EngineCheckpoint
  ): Promise<void> | void;
  shouldStop?(): Promise<boolean> | boolean;
  log?(node: string, message: string): void;
};

export type EngineParams = {
  definition: FlowDefinition;
  registry: NodeRegistry;
  services: FlowServices;
  run: RunInfo;
  triggerNode: string;
  triggerItems: FlowItem[];
  checkpoint?: EngineCheckpoint | null;
  /** Decisions for nodes that were waiting, keyed by node name. */
  resumes?: Record<string, ResumeInput>;
  /** Stop starting nodes after this moment (epoch ms) and checkpoint. */
  deadline: number;
  /** The run as a whole must finish by this moment (epoch ms). */
  runDeadline?: number;
  concurrency?: number;
  hooks?: EngineHooks;
  signal?: AbortSignal;
  variables?: Record<string, unknown>;
};

export type EngineResult = {
  status: "success" | "failed" | "waiting" | "budget" | "canceled";
  checkpoint: EngineCheckpoint;
  error: { node: string | null; message: string; code: string } | null;
  /** Items produced by the last nodes in the graph. */
  resultItems: FlowItem[];
  resultNodes: string[];
};

const COUNTER_CAPS: Record<keyof FlowCounters, number> = {
  nodeExecutions: FLOW_LIMITS.maxNodeExecutions,
  httpCalls: FLOW_LIMITS.maxHttpCalls,
  toolCalls: FLOW_LIMITS.maxToolCalls,
  aiCalls: FLOW_LIMITS.maxAiCalls,
  notifications: FLOW_LIMITS.maxNotifications,
  tableWrites: FLOW_LIMITS.maxTableWrites,
  dataBytes: FLOW_LIMITS.maxRunDataBytes,
};

const COUNTER_LABELS: Record<keyof FlowCounters, string> = {
  nodeExecutions: "node executions",
  httpCalls: "HTTP requests",
  toolCalls: "tool calls",
  aiCalls: "AI calls",
  notifications: "notifications",
  tableWrites: "table writes",
  dataBytes: "data",
};

export function emptyCounters(): FlowCounters {
  return { nodeExecutions: 0, httpCalls: 0, toolCalls: 0, aiCalls: 0, notifications: 0, tableWrites: 0, dataBytes: 0 };
}

export function emptyNodeSummary(): NodeRunSummary {
  return {
    status: "pending",
    started_at: null,
    finished_at: null,
    duration_ms: null,
    attempts: 0,
    output_counts: {},
    input_count: 0,
    error: null,
    simulated: false,
    note: null,
  };
}

export function emptyCheckpoint(definition: FlowDefinition): EngineCheckpoint {
  return {
    nodes: Object.fromEntries(definition.nodes.map((n) => [n.name, emptyNodeSummary()])),
    outputs: {},
    waiting: [],
    counters: emptyCounters(),
  };
}

function cloneItems(items: FlowItem[]): FlowItem[] {
  return items.map((item) => ({
    json: structuredClone(item.json),
    ...(item.lineage ? { lineage: { ...item.lineage } } : {}),
  }));
}

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

export function toFlowError(error: unknown, node: string | null): FlowError {
  if (error instanceof FlowError) return error.node || !node ? error : new FlowError(error.code, error.message, { node, retryable: error.retryable });
  if (error instanceof ExpressionError) return new FlowError("expression", error.message, { node });
  const message = error instanceof Error ? error.message : String(error);
  return new FlowError("node", message || "Unknown error", { node, retryable: true });
}

/** Errors a retry cannot fix. */
function isFinalError(error: FlowError) {
  return ["validation", "limit", "policy", "canceled", "expression"].includes(error.code);
}

function normalizeOutputs(
  raw: Record<string, FlowItem[]>,
  ports: string[],
  nodeName: string
): Record<string, FlowItem[]> {
  const out: Record<string, FlowItem[]> = {};
  for (const [port, items] of Object.entries(raw)) {
    if (!ports.includes(port)) {
      throw new FlowError("node", `Node '${nodeName}' produced output '${port}', which it does not declare (${ports.join(", ")}).`, { node: nodeName });
    }
    if (!Array.isArray(items)) throw new FlowError("node", `Node '${nodeName}' returned invalid items for '${port}'.`, { node: nodeName });
    if (items.length > FLOW_LIMITS.maxItemsPerNode) {
      throw new FlowError(
        "limit",
        `Node '${nodeName}' produced ${items.length} items; the limit is ${FLOW_LIMITS.maxItemsPerNode}. Add a Limit or Filter step, or process in batches.`,
        { node: nodeName }
      );
    }
    out[port] = items.map((item) => {
      const json = isPlainObject(item?.json) ? item.json : { value: item?.json ?? null };
      const plain = toJsonValue(json) as Record<string, unknown>;
      return { json: plain, ...(item?.lineage ? { lineage: item.lineage } : {}) };
    });
  }
  for (const port of ports) out[port] ??= [];
  return out;
}

export async function executeFlow(params: EngineParams): Promise<EngineResult> {
  const { definition, registry, services, run } = params;
  const graph = buildGraph(definition);
  const guarded = computeGuarded(graph);
  const state: EngineCheckpoint = params.checkpoint
    ? structuredClone(params.checkpoint)
    : emptyCheckpoint(definition);
  for (const node of definition.nodes) state.nodes[node.name] ??= emptyNodeSummary();
  const concurrency = Math.max(1, Math.min(params.concurrency ?? 4, 8));
  const resumes = params.resumes ?? {};
  const variables = Object.freeze({ ...(params.variables ?? {}) });

  // A node that was running when a worker died, or that failed, runs again.
  for (const summary of Object.values(state.nodes)) {
    if (summary.status === "running" || summary.status === "error") {
      summary.status = "pending";
      summary.error = null;
    }
  }
  // A waiting node that now has a decision becomes runnable again.
  for (const name of Object.keys(resumes)) {
    if (state.nodes[name]?.status === "waiting") state.nodes[name].status = "pending";
  }
  state.waiting = state.waiting.filter((w) => state.nodes[w.node]?.status === "waiting");

  const running = new Map<string, Promise<void>>();
  let failure: EngineResult["error"] = null;
  let canceled = false;
  let budgetHit = false;
  const helpers = createExpressionHelpers(run.timezone);

  const isChosenTrigger = (name: string) => name === params.triggerNode;

  function edgeState(from: string, port: string | undefined): "pending" | "inactive" | "active" {
    const status = state.nodes[from]?.status;
    if (status === "success" || status === "disabled") {
      const items = state.outputs[from]?.[port ?? "main"];
      return items && items.length > 0 ? "active" : "inactive";
    }
    if (status === "skipped") return "inactive";
    return "pending";
  }

  function classify(name: string): "ready" | "skip" | "blocked" | "done" {
    if (state.nodes[name].status !== "pending") return "done";
    const feeders = graph.incoming.get(name) ?? [];
    if (feeders.length === 0) return isChosenTrigger(name) ? "ready" : "skip";
    const states = feeders.map((edge) => edgeState(edge.from, edge.output));
    if (states.includes("pending")) return "blocked";
    return states.includes("active") ? "ready" : "skip";
  }

  function gatherInputs(name: string, portCount: number): FlowItem[][] {
    if (isChosenTrigger(name) && (graph.incoming.get(name) ?? []).length === 0) {
      return [cloneItems(params.triggerItems)];
    }
    const inputs: FlowItem[][] = Array.from({ length: Math.max(1, portCount) }, () => []);
    for (const edge of graph.incoming.get(name) ?? []) {
      const items = state.outputs[edge.from]?.[edge.output ?? "main"] ?? [];
      const slot = Math.min(edge.input ?? 0, inputs.length - 1);
      inputs[slot].push(...cloneItems(items));
    }
    return inputs;
  }

  function makeScope(def: FlowNodeDef, inputs: FlowItem[][], index: number, extra?: ExprScope): ExprScope {
    const items = inputs[0] ?? [];
    const current = items[index];
    const outputsOf = (name: string): FlowItem[] => {
      const status = state.nodes[name]?.status;
      if (!graph.nodes.has(name)) throw new ExpressionError(`There is no node named '${name}'.`);
      if (status !== "success" && status !== "disabled") {
        throw new ExpressionError(`Node '${name}' has not produced data yet.`);
      }
      const ports = state.outputs[name] ?? {};
      const first = Object.keys(ports)[0];
      return ports.main ?? (first ? ports[first] : []) ?? [];
    };
    const nodeRef = (name: string): Namespace => {
      const list = outputsOf(name);
      const matchIndex = current?.lineage?.[name];
      const paired = matchIndex !== undefined ? list[matchIndex] : list[index] ?? list[0];
      return new Namespace("node", {
        all: trustFunction(() => list),
        first: trustFunction(() => list[0]),
        last: trustFunction(() => list[list.length - 1]),
        itemMatching: trustFunction((i: unknown) => list[Number(i)]),
        item: paired,
        json: list[0]?.json,
        isExecuted: true,
      });
    };
    const legacy: Record<string, unknown> = {};
    for (const name of graph.order) {
      const status = state.nodes[name]?.status;
      if (status === "success" || status === "disabled") {
        Object.defineProperty(legacy, name, { enumerable: true, get: () => nodeRef(name) });
      }
    }
    const triggerItems = state.outputs[params.triggerNode]?.main ?? params.triggerItems;
    return {
      ...helpers,
      $json: current?.json ?? {},
      $index: index,
      $itemIndex: index,
      $input: new Namespace("$input", {
        all: trustFunction(() => items),
        first: trustFunction(() => items[0]),
        last: trustFunction(() => items[items.length - 1]),
        item: current,
        json: current?.json ?? {},
      }),
      $: trustFunction((name: unknown) => nodeRef(String(name))),
      $node: new Namespace("$node", legacy),
      $trigger: triggerItems[0]?.json ?? {},
      $vars: variables,
      $workflow: { id: run.flowId, name: run.flowName },
      $run: { id: run.id, mode: run.mode, startedAt: run.startedAt, dryRun: run.dryRun },
      ...(extra ?? {}),
    };
  }

  function charge(kind: keyof FlowCounters, amount = 1) {
    state.counters[kind] += amount;
    if (state.counters[kind] > COUNTER_CAPS[kind]) {
      throw new FlowError(
        "limit",
        `This run used more than ${COUNTER_CAPS[kind]} ${COUNTER_LABELS[kind]}, which is the limit for one run.`
      );
    }
  }

  async function settle(name: string, outputs: Record<string, FlowItem[]> | null) {
    try {
      await params.hooks?.onNodeSettled?.(name, state.nodes[name], outputs, state);
    } catch {
      // Persistence trouble must not turn a finished node into a failed one;
      // the runner reconciles from the checkpoint it returns.
    }
  }

  async function runNode(name: string): Promise<void> {
    const def = graph.nodes.get(name) as FlowNodeDef;
    const type = registry.get(def.type);
    const summary = state.nodes[name];
    const startedAt = Date.now();

    const fail = async (error: FlowError) => {
      summary.status = "error";
      summary.error = truncate(error.message, 500);
      summary.finished_at = new Date().toISOString();
      summary.duration_ms = Date.now() - startedAt;
      failure ??= { node: name, message: error.message, code: error.code };
      await settle(name, null);
    };

    if (!type) {
      await fail(new FlowError("validation", `Node '${name}' has unknown type '${def.type}'.`, { node: name }));
      return;
    }

    const wasWaiting = resumes[name] !== undefined;
    let inputs = gatherInputs(name, type.inputs);
    if (def.settings?.executeOnce && inputs[0].length > 1) inputs = [inputs[0].slice(0, 1), ...inputs.slice(1)];
    summary.input_count = inputs.reduce((sum, list) => sum + list.length, 0);
    summary.started_at ??= new Date().toISOString();
    summary.status = "running";

    if (def.settings?.disabled) {
      const passthrough = normalizeOutputs({ main: inputs[0] }, ["main"], name);
      state.outputs[name] = passthrough;
      summary.status = "disabled";
      summary.output_counts = { main: passthrough.main.length };
      summary.finished_at = new Date().toISOString();
      summary.duration_ms = 0;
      summary.note = "Disabled; passed its input through.";
      await settle(name, passthrough);
      return;
    }

    try {
      charge("nodeExecutions");
    } catch (error) {
      await fail(toFlowError(error, name));
      return;
    }

    const hasExpressions = collectExpressions(def.parameters).length > 0;
    let memo: Record<string, unknown> | null = null;
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    params.signal?.addEventListener("abort", onAbort, { once: true });

    const context: NodeContext = {
      node: def,
      inputs,
      items: inputs[0],
      run,
      services,
      signal: controller.signal,
      ...(wasWaiting ? { resume: resumes[name] } : {}),
      guarded: guarded.get(name) === true,
      evaluate: (value, index = 0, extra) => resolveValue(value, makeScope(def, inputs, index, extra)),
      params: (index = 0, extra) => {
        if (!hasExpressions && memo) return memo;
        const resolved = hasExpressions ? resolveValue(def.parameters, makeScope(def, inputs, index, extra)) : def.parameters;
        const { value, issues } = validateParams(type.params, resolved, { runtime: true });
        if (issues.length > 0) {
          throw new FlowError("validation", `Node '${name}' has invalid parameters: ${issues.slice(0, 4).join(" ")}`, { node: name });
        }
        if (!hasExpressions) memo = value;
        return value;
      },
      charge,
      log: (message) => params.hooks?.log?.(name, message),
    };

    const maxTries = def.settings?.retryOnFail ? Math.min(Math.max(def.settings.maxTries ?? 3, 1), FLOW_LIMITS.maxRetries) : 1;
    const timeoutMs = def.settings?.timeoutMs ?? FLOW_LIMITS.defaultNodeTimeoutMs;
    let outcome: NodeOutcome | null = null;
    let lastError: FlowError | null = null;

    try {
      for (let attempt = 1; attempt <= maxTries; attempt += 1) {
        summary.attempts = attempt;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(new FlowError("timeout", `Node '${name}' took longer than ${Math.round(timeoutMs / 1000)}s.`, { node: name, retryable: true }));
            }, timeoutMs);
          });
          const work = wasWaiting && type.resume ? type.resume(context) : wasWaiting ? defaultResume(context) : type.execute(context);
          outcome = await Promise.race([work, timeout]);
          lastError = null;
          break;
        } catch (error) {
          lastError = toFlowError(error, name);
          if (isFinalError(lastError) || attempt >= maxTries || params.signal?.aborted) break;
          await sleep(Math.min(def.settings?.waitBetweenTriesMs ?? 1000, FLOW_LIMITS.maxRetryWaitMs), params.signal);
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
    } finally {
      params.signal?.removeEventListener("abort", onAbort);
    }

    if (lastError || !outcome) {
      const error = lastError ?? new FlowError("node", "The node did not return a result.", { node: name });
      const mode = def.settings?.onError ?? "stop";
      if (mode === "continue" || mode === "error_output") {
        const failed = inputs[0].length > 0 ? inputs[0] : [{ json: {} }];
        const tagged: FlowItem[] = failed.map((item) => ({
          json: { ...item.json, _error: { message: truncate(error.message, 300), node: name } },
          ...(item.lineage ? { lineage: item.lineage } : {}),
        }));
        const ports = ["main", ...(mode === "error_output" ? ["error"] : [])];
        const outputs = normalizeOutputs(mode === "error_output" ? { main: [], error: tagged } : { main: tagged }, ports, name);
        state.outputs[name] = outputs;
        summary.status = "success";
        summary.error = truncate(error.message, 500);
        summary.note = `Failed but continued (${mode}).`;
        summary.output_counts = Object.fromEntries(Object.entries(outputs).map(([k, v]) => [k, v.length]));
        summary.finished_at = new Date().toISOString();
        summary.duration_ms = Date.now() - startedAt;
        await settle(name, outputs);
        return;
      }
      await fail(error);
      return;
    }

    if ("pause" in outcome) {
      summary.status = "waiting";
      summary.finished_at = null;
      summary.duration_ms = Date.now() - startedAt;
      const pause = outcome.pause;
      const entry: PendingWait =
        pause.kind === "wait"
          ? { node: name, kind: "wait", resume_at: pause.resumeAt, expires_at: null, prompt: pause.note, preview: null, digest: null }
          : { node: name, kind: "approval", resume_at: null, expires_at: pause.expiresAt, prompt: pause.prompt, preview: pause.preview, digest: pause.digest };
      state.waiting = [...state.waiting.filter((w) => w.node !== name), entry];
      summary.note = pause.kind === "wait" ? `Waiting until ${pause.resumeAt}.` : "Waiting for your approval.";
      await settle(name, null);
      return;
    }

    try {
      const ports = [...type.outputs(def.parameters), ...(def.settings?.onError === "error_output" ? ["error"] : [])];
      let outputs = normalizeOutputs(outcome.outputs, ports, name);
      const produced = Object.values(outputs).reduce((sum, list) => sum + list.length, 0);
      if (produced === 0 && def.settings?.alwaysOutputData) outputs = { ...outputs, [ports[0]]: [{ json: {} }] };
      const firstPort = ports[0];
      outputs[firstPort] = outputs[firstPort].map((item, index) => ({
        json: item.json,
        lineage: { ...(item.lineage ?? {}), [name]: index },
      }));
      const bytes = sizeOf(outputs);
      if (bytes > FLOW_LIMITS.maxNodeOutputBytes) {
        throw new FlowError(
          "limit",
          `Node '${name}' produced ${Math.round(bytes / 1024)} KB of data; the limit is ${FLOW_LIMITS.maxNodeOutputBytes / 1024} KB. Filter, limit or summarize before this point.`,
          { node: name }
        );
      }
      charge("dataBytes", bytes);
      state.outputs[name] = outputs;
      summary.status = "success";
      summary.output_counts = Object.fromEntries(Object.entries(outputs).map(([k, v]) => [k, v.length]));
      summary.simulated = outcome.simulated === true;
      summary.note = outcome.note ? truncate(outcome.note, 300) : null;
      summary.error = null;
      summary.finished_at = new Date().toISOString();
      summary.duration_ms = Date.now() - startedAt;
      state.waiting = state.waiting.filter((w) => w.node !== name);
      await settle(name, outputs);
    } catch (error) {
      await fail(toFlowError(error, name));
    }
  }

  // Mark nodes that cannot run on this pass and start those that can.
  function propagateSkips() {
    let changed = true;
    while (changed) {
      changed = false;
      for (const name of graph.order) {
        if (classify(name) === "skip") {
          const summary = state.nodes[name];
          summary.status = "skipped";
          summary.note = "No data reached this node.";
          summary.finished_at = new Date().toISOString();
          state.outputs[name] = {};
          changed = true;
        }
      }
    }
  }

  for (;;) {
    if (!failure && !canceled && params.hooks?.shouldStop && (await params.hooks.shouldStop())) canceled = true;
    if (!failure && !canceled && params.signal?.aborted) canceled = true;
    if (!failure && params.runDeadline && Date.now() > params.runDeadline) {
      failure = { node: null, message: "The run exceeded its maximum duration.", code: "timeout" };
    }

    propagateSkips();

    if (!failure && !canceled) {
      const ready = graph.order.filter((name) => classify(name) === "ready" && !running.has(name));
      for (const name of ready) {
        if (running.size >= concurrency) break;
        if (Date.now() >= params.deadline) { budgetHit = true; break; }
        const task = runNode(name).catch((error) => {
          const summary = state.nodes[name];
          summary.status = "error";
          summary.error = error instanceof Error ? truncate(error.message, 500) : "Unexpected error";
          failure ??= { node: name, message: summary.error, code: "node" };
        }).finally(() => { running.delete(name); });
        running.set(name, task);
      }
    }

    if (running.size === 0) break;
    await Promise.race(running.values());
  }

  const leaves = graph.order.filter((name) => (graph.outgoing.get(name) ?? []).length === 0);
  const resultNodes: string[] = [];
  const resultItems: FlowItem[] = [];
  for (const name of leaves) {
    const status = state.nodes[name].status;
    if (status !== "success" && status !== "disabled") continue;
    const ports = state.outputs[name] ?? {};
    const items = Object.entries(ports).filter(([port]) => port !== "error").flatMap(([, list]) => list);
    if (items.length > 0) {
      resultNodes.push(name);
      resultItems.push(...items);
    }
  }

  const anyReady = !failure && !canceled && graph.order.some((name) => classify(name) === "ready");
  let status: EngineResult["status"];
  if (failure) status = "failed";
  else if (canceled) status = "canceled";
  else if (budgetHit && anyReady) status = "budget";
  else if (state.waiting.length > 0) status = "waiting";
  else status = "success";

  return { status, checkpoint: state, error: failure, resultItems: resultItems.slice(0, 100), resultNodes };
}

async function defaultResume(context: NodeContext): Promise<NodeOutcome> {
  return { outputs: { main: context.items } };
}

