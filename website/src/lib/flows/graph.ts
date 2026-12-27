import { isValidTimeZone } from "./datetime";
import { referencedNodeNames, validateExpressionSyntax } from "./expr";
import { isBlockedKey, isPlainObject, sizeOf } from "./json";
import { FLOW_LIMITS } from "./limits";
import { validateParams } from "./params";
import type { NodeRegistry } from "./registry";
import type {
  FlowDefinition,
  FlowEdgeDef,
  FlowNodeDef,
  FlowNodeSettings,
  FlowRisk,
  FlowSettings,
} from "./types";

export const DEFAULT_FLOW_SETTINGS: FlowSettings = Object.freeze({
  timezone: "UTC",
  errorFlowId: null,
  notifyOnFailure: true,
  maxRunSeconds: FLOW_LIMITS.defaultMaxRunSeconds,
  concurrency: "allow",
});

const NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} _\-.():#&'?!,/+%@]{0,79}$/u;
const APPROVAL_NODE = "core.approval";
const RISK_RANK: Record<FlowRisk, number> = { read: 0, draft: 1, write: 2, publish: 3, blocked: 4 };

export function maxRisk(a: FlowRisk, b: FlowRisk): FlowRisk {
  return RISK_RANK[a] >= RISK_RANK[b] ? a : b;
}

export type Graph = {
  nodes: Map<string, FlowNodeDef>;
  incoming: Map<string, FlowEdgeDef[]>;
  outgoing: Map<string, FlowEdgeDef[]>;
  /** Definition order, which is also the tie-break for execution order. */
  order: string[];
};

export type ValidationReport = {
  ok: boolean;
  errors: string[];
  warnings: string[];
  definition: FlowDefinition | null;
  triggers: Array<{ node: string; type: string }>;
  /** Nodes that change something outside Rearvy or inside the user's accounts. */
  sideEffects: Array<{ node: string; risk: FlowRisk }>;
  approvalGates: string[];
};

export type ValidationOptions = {
  registry: NodeRegistry;
  classifyTool?: (toolName: string) => FlowRisk | null;
};

function readString(value: unknown, max: number): string | null {
  return typeof value === "string" ? value.trim().slice(0, max) : null;
}

function clampInt(value: unknown, min: number, max: number, fallback: number) {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), min), max) : fallback;
}

export function normalizeSettings(input: unknown, errors: string[] = []): FlowSettings {
  const raw = isPlainObject(input) ? input : {};
  const timezone = readString(raw.timezone, 64) || DEFAULT_FLOW_SETTINGS.timezone;
  if (!isValidTimeZone(timezone)) {
    errors.push(`settings.timezone '${timezone}' is not a valid IANA timezone such as "Europe/London".`);
  }
  const errorFlowId = readString(raw.errorFlowId, 200) || null;
  return {
    timezone: isValidTimeZone(timezone) ? timezone : "UTC",
    errorFlowId,
    notifyOnFailure: raw.notifyOnFailure === undefined ? true : raw.notifyOnFailure === true,
    maxRunSeconds: clampInt(raw.maxRunSeconds, 10, FLOW_LIMITS.maxMaxRunSeconds, FLOW_LIMITS.defaultMaxRunSeconds),
    concurrency: raw.concurrency === "skip" ? "skip" : "allow",
  };
}

function normalizeNodeSettings(input: unknown, where: string, errors: string[]): FlowNodeSettings | undefined {
  if (input === undefined || input === null) return undefined;
  if (!isPlainObject(input)) {
    errors.push(`${where}: settings must be an object.`);
    return undefined;
  }
  const allowed = new Set([
    "disabled", "retryOnFail", "maxTries", "waitBetweenTriesMs", "onError",
    "alwaysOutputData", "executeOnce", "timeoutMs", "notes",
  ]);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) errors.push(`${where}: unknown setting '${key}'. Valid settings: ${[...allowed].join(", ")}.`);
  }
  const out: FlowNodeSettings = {};
  if (input.disabled !== undefined) out.disabled = input.disabled === true;
  if (input.retryOnFail !== undefined) out.retryOnFail = input.retryOnFail === true;
  if (input.maxTries !== undefined) out.maxTries = clampInt(input.maxTries, 1, FLOW_LIMITS.maxRetries, 3);
  if (input.waitBetweenTriesMs !== undefined) {
    out.waitBetweenTriesMs = clampInt(input.waitBetweenTriesMs, 0, FLOW_LIMITS.maxRetryWaitMs, 1000);
  }
  if (input.onError !== undefined) {
    if (input.onError === "stop" || input.onError === "continue" || input.onError === "error_output") {
      out.onError = input.onError;
    } else {
      errors.push(`${where}: onError must be stop, continue or error_output.`);
    }
  }
  if (input.alwaysOutputData !== undefined) out.alwaysOutputData = input.alwaysOutputData === true;
  if (input.executeOnce !== undefined) out.executeOnce = input.executeOnce === true;
  if (input.timeoutMs !== undefined) out.timeoutMs = clampInt(input.timeoutMs, 1000, FLOW_LIMITS.maxNodeTimeoutMs, FLOW_LIMITS.defaultNodeTimeoutMs);
  const notes = readString(input.notes, FLOW_LIMITS.maxNotesLength);
  if (notes) out.notes = notes;
  return out;
}

/** Output ports for a node including the optional error port. */
export function outputPorts(def: FlowNodeDef, registry: NodeRegistry): string[] {
  const type = registry.get(def.type);
  if (!type) return ["main"];
  let ports: string[];
  try {
    ports = type.outputs(def.parameters ?? {});
  } catch {
    ports = ["main"];
  }
  return def.settings?.onError === "error_output" ? [...ports, "error"] : ports;
}

/**
 * Shapes untrusted input into a FlowDefinition. It never throws; problems come
 * back as messages so Rearvy can show them and try again.
 */
export function normalizeDefinition(
  input: unknown,
  registry: NodeRegistry
): { definition: FlowDefinition | null; errors: string[] } {
  const errors: string[] = [];
  if (!isPlainObject(input)) return { definition: null, errors: ["The automation definition must be an object with nodes and connections."] };

  const rawNodes = Array.isArray(input.nodes) ? input.nodes : null;
  if (!rawNodes) errors.push("'nodes' must be a list.");
  const rawEdges = input.connections === undefined ? [] : Array.isArray(input.connections) ? input.connections : null;
  if (!rawEdges) errors.push("'connections' must be a list.");

  const nodes: FlowNodeDef[] = [];
  for (const [index, raw] of (rawNodes ?? []).entries()) {
    if (!isPlainObject(raw)) {
      errors.push(`nodes[${index}] must be an object.`);
      continue;
    }
    const name = readString(raw.name, FLOW_LIMITS.maxNameLength + 1);
    const type = readString(raw.type, 80);
    if (!name || !NAME_PATTERN.test(name) || isBlockedKey(name)) {
      errors.push(`nodes[${index}]: name must be 1-${FLOW_LIMITS.maxNameLength} characters, start with a letter or number, and use only letters, numbers, spaces and _-.():#&'?!,/+%@.`);
      continue;
    }
    if (!type) {
      errors.push(`node '${name}': type is required.`);
      continue;
    }
    const parameters = raw.parameters === undefined ? {} : raw.parameters;
    if (!isPlainObject(parameters)) {
      errors.push(`node '${name}': parameters must be an object.`);
      continue;
    }
    const settings = normalizeNodeSettings(raw.settings, `node '${name}'`, errors);
    nodes.push({ name, type, parameters, ...(settings ? { settings } : {}) });
  }

  const nameSet = new Set<string>();
  for (const node of nodes) {
    const key = node.name.toLowerCase();
    if (nameSet.has(key)) errors.push(`Two nodes are named '${node.name}'. Node names must be unique (ignoring case).`);
    nameSet.add(key);
  }
  const byName = new Map(nodes.map((n) => [n.name, n]));

  const edges: FlowEdgeDef[] = [];
  for (const [index, raw] of (rawEdges ?? []).entries()) {
    if (!isPlainObject(raw)) {
      errors.push(`connections[${index}] must be an object like { "from": "A", "to": "B" }.`);
      continue;
    }
    const from = readString(raw.from, 200);
    const to = readString(raw.to, 200);
    if (!from || !to) {
      errors.push(`connections[${index}] needs both 'from' and 'to'.`);
      continue;
    }
    const source = byName.get(from);
    const output = readString(raw.output, 80);
    const edge: FlowEdgeDef = {
      from,
      to,
      output: output || (source ? outputPorts(source, registry)[0] : "main"),
      input: raw.input === undefined ? 0 : clampInt(raw.input, 0, 7, 0),
    };
    edges.push(edge);
  }

  const settings = normalizeSettings(input.settings, errors);
  if (errors.length > 0) return { definition: null, errors };
  return { definition: { nodes, connections: edges, settings }, errors };
}

export function buildGraph(definition: FlowDefinition): Graph {
  const nodes = new Map<string, FlowNodeDef>();
  const incoming = new Map<string, FlowEdgeDef[]>();
  const outgoing = new Map<string, FlowEdgeDef[]>();
  for (const node of definition.nodes) {
    nodes.set(node.name, node);
    incoming.set(node.name, []);
    outgoing.set(node.name, []);
  }
  for (const edge of definition.connections) {
    incoming.get(edge.to)?.push(edge);
    outgoing.get(edge.from)?.push(edge);
  }
  return { nodes, incoming, outgoing, order: definition.nodes.map((n) => n.name) };
}

/** Kahn's algorithm. Returns the order, or the nodes left in a cycle. */
export function topologicalOrder(graph: Graph): { order: string[]; cyclic: string[] } {
  const indegree = new Map<string, number>();
  for (const name of graph.order) indegree.set(name, graph.incoming.get(name)?.length ?? 0);
  const ready = graph.order.filter((name) => indegree.get(name) === 0);
  const order: string[] = [];
  while (ready.length > 0) {
    const name = ready.shift() as string;
    order.push(name);
    for (const edge of graph.outgoing.get(name) ?? []) {
      const left = (indegree.get(edge.to) ?? 0) - 1;
      indegree.set(edge.to, left);
      if (left === 0) ready.push(edge.to);
    }
  }
  const cyclic = graph.order.filter((name) => !order.includes(name));
  return { order, cyclic };
}

export function defaultClassifyTool(): null {
  return null;
}

/**
 * A node is guarded when every connection into it comes, directly or through
 * other guarded nodes, from the 'approved' output of an approval node. Anything
 * that can publish outside Rearvy must be guarded, so a person decides first.
 */
export function computeGuarded(graph: Graph): Map<string, boolean> {
  const guarded = new Map<string, boolean>();
  const { order } = topologicalOrder(graph);
  const gatedEdge = (edge: FlowEdgeDef) => {
    const src = graph.nodes.get(edge.from);
    if (!src) return false;
    if (src.type === APPROVAL_NODE) return (edge.output ?? "approved") === "approved";
    return guarded.get(edge.from) === true;
  };
  for (const name of order) {
    const feeders = graph.incoming.get(name) ?? [];
    guarded.set(name, feeders.length > 0 && feeders.every(gatedEdge));
  }
  return guarded;
}

/**
 * Validates a definition completely: shape, parameters, expressions, graph
 * structure and safety policy. Nothing is executed. Rearvy reads the messages
 * and repairs the definition, so each one says what is wrong and how to fix it.
 */
export function validateDefinition(input: unknown, options: ValidationOptions): ValidationReport {
  const { registry } = options;
  const classifyTool = options.classifyTool ?? defaultClassifyTool;
  const warnings: string[] = [];
  const normalized = normalizeDefinition(input, registry);
  const errors = [...normalized.errors];
  const empty: ValidationReport = {
    ok: false, errors, warnings, definition: null, triggers: [], sideEffects: [], approvalGates: [],
  };
  const definition = normalized.definition;
  if (!definition) return empty;

  if (definition.nodes.length === 0) errors.push("The automation has no nodes. Start with a trigger node.");
  if (definition.nodes.length > FLOW_LIMITS.maxNodes) errors.push(`An automation can have at most ${FLOW_LIMITS.maxNodes} nodes.`);
  if (definition.connections.length > FLOW_LIMITS.maxConnections) errors.push(`An automation can have at most ${FLOW_LIMITS.maxConnections} connections.`);
  if (sizeOf(definition) > FLOW_LIMITS.maxDefinitionBytes) errors.push("The automation definition is too large.");

  const graph = buildGraph(definition);
  const triggers: ValidationReport["triggers"] = [];
  const sideEffects: ValidationReport["sideEffects"] = [];
  const nodeRisk = new Map<string, FlowRisk>();
  const validatedParams = new Map<string, Record<string, unknown>>();

  for (const node of definition.nodes) {
    const type = registry.get(node.type);
    if (!type) {
      const near = registry.list().map((t) => t.type).filter((t) => t.split(".")[1] === node.type.split(".")[1]).slice(0, 3);
      errors.push(`node '${node.name}': unknown type '${node.type}'.${near.length ? ` Did you mean ${near.join(" or ")}?` : " Call the catalog to see valid node types."}`);
      continue;
    }
    if (sizeOf(node.parameters) > FLOW_LIMITS.maxParameterBytes) {
      errors.push(`node '${node.name}': parameters are larger than ${FLOW_LIMITS.maxParameterBytes / 1024} KB.`);
      continue;
    }
    const { value, issues } = validateParams(type.params, node.parameters, { runtime: false });
    issues.forEach((issue) => errors.push(`node '${node.name}': ${issue}`));
    validateExpressionSyntax(node.parameters).forEach((issue) => errors.push(`node '${node.name}': ${issue}`));
    if (issues.length === 0 && type.validate) {
      type.validate(value).forEach((issue) => errors.push(`node '${node.name}': ${issue}`));
    }
    validatedParams.set(node.name, value);
    if (type.isTrigger) triggers.push({ node: node.name, type: node.type });
    if (node.settings?.onError === "error_output" && type.isTrigger) {
      errors.push(`node '${node.name}': a trigger cannot use onError=error_output.`);
    }
  }

  if (triggers.length === 0 && definition.nodes.length > 0) {
    errors.push("The automation needs at least one trigger node (for example trigger.manual, trigger.schedule or trigger.webhook).");
  }
  if (triggers.length > 5) errors.push("An automation can have at most 5 trigger nodes.");
  const typeCounts = new Map<string, number>();
  for (const t of triggers) typeCounts.set(t.type, (typeCounts.get(t.type) ?? 0) + 1);
  if ((typeCounts.get("trigger.manual") ?? 0) > 1) errors.push("Use at most one trigger.manual node.");
  if ((typeCounts.get("trigger.error") ?? 0) > 1) errors.push("Use at most one trigger.error node.");

  // Connections.
  const seenEdges = new Set<string>();
  for (const edge of definition.connections) {
    const source = graph.nodes.get(edge.from);
    const target = graph.nodes.get(edge.to);
    if (!source) { errors.push(`connection ${edge.from} -> ${edge.to}: there is no node named '${edge.from}'.`); continue; }
    if (!target) { errors.push(`connection ${edge.from} -> ${edge.to}: there is no node named '${edge.to}'.`); continue; }
    if (edge.from === edge.to) { errors.push(`node '${edge.from}' cannot connect to itself.`); continue; }
    const sourceType = registry.get(source.type);
    const targetType = registry.get(target.type);
    if (!sourceType || !targetType) continue;
    const ports = outputPorts({ ...source, parameters: validatedParams.get(source.name) ?? source.parameters }, registry);
    if (!ports.includes(edge.output ?? "main")) {
      errors.push(`connection ${edge.from} -> ${edge.to}: '${edge.from}' has no output '${edge.output}'. Its outputs are: ${ports.join(", ")}.`);
    }
    if (targetType.isTrigger) errors.push(`connection ${edge.from} -> ${edge.to}: '${edge.to}' is a trigger and cannot receive data.`);
    else if ((edge.input ?? 0) >= targetType.inputs) {
      errors.push(`connection ${edge.from} -> ${edge.to}: '${edge.to}' has ${targetType.inputs} input${targetType.inputs === 1 ? "" : "s"}, so input ${edge.input} does not exist.`);
    }
    const key = `${edge.from}|${edge.output}|${edge.to}|${edge.input}`;
    if (seenEdges.has(key)) errors.push(`connection ${edge.from} -> ${edge.to} is listed twice.`);
    seenEdges.add(key);
  }

  // Every non-trigger node must be fed by something.
  for (const node of definition.nodes) {
    const type = registry.get(node.type);
    if (!type || type.isTrigger) continue;
    const feeders = graph.incoming.get(node.name) ?? [];
    if (feeders.length === 0) {
      errors.push(`node '${node.name}' is not connected to anything. Connect a node into it, or remove it.`);
    } else if (type.inputs > 1) {
      const used = new Set(feeders.map((e) => e.input ?? 0));
      for (let i = 0; i < type.inputs; i += 1) {
        if (!used.has(i)) warnings.push(`node '${node.name}' has no connection into input ${i}.`);
      }
    }
  }

  // Acyclic.
  const { order, cyclic } = topologicalOrder(graph);
  if (cyclic.length > 0) {
    errors.push(`The automation loops back on itself (${cyclic.slice(0, 5).join(" -> ")}). Automations must be acyclic; nodes already run once per item, so use batch options or a sub-flow instead of a loop.`);
  }

  // Expression references must point upstream.
  if (cyclic.length === 0) {
    const ancestors = new Map<string, Set<string>>();
    for (const name of order) {
      const set = new Set<string>();
      for (const edge of graph.incoming.get(name) ?? []) {
        set.add(edge.from);
        ancestors.get(edge.from)?.forEach((a) => set.add(a));
      }
      ancestors.set(name, set);
    }
    for (const node of definition.nodes) {
      for (const ref of referencedNodeNames(node.parameters)) {
        if (!graph.nodes.has(ref)) {
          errors.push(`node '${node.name}' reads node '${ref}' in an expression, but no node has that name.`);
        } else if (ref !== node.name && !ancestors.get(node.name)?.has(ref)) {
          errors.push(`node '${node.name}' reads the output of '${ref}', which does not run before it. Connect '${ref}' upstream of '${node.name}'.`);
        } else if (ref === node.name) {
          errors.push(`node '${node.name}' cannot read its own output.`);
        }
      }
    }
  }

  // Safety policy.
  for (const node of definition.nodes) {
    const type = registry.get(node.type);
    if (!type) continue;
    let risk: FlowRisk = "read";
    try {
      risk = type.risk ? type.risk(validatedParams.get(node.name) ?? node.parameters, { classifyTool: (n) => classifyTool(n) }) : "read";
    } catch {
      risk = "write";
    }
    nodeRisk.set(node.name, risk);
    if (risk === "blocked") {
      errors.push(`node '${node.name}' uses something automations are not allowed to do on their own (${describeBlocked(node, validatedParams.get(node.name))}).`);
    } else if (risk === "write" || risk === "publish") {
      sideEffects.push({ node: node.name, risk });
    }
  }

  const approvalGates = definition.nodes.filter((n) => n.type === APPROVAL_NODE).map((n) => n.name);
  if (cyclic.length === 0) {
    const guarded = computeGuarded(graph);
    for (const { node, risk } of sideEffects) {
      if (risk !== "publish") continue;
      const def = definition.nodes.find((n) => n.name === node);
      const type = def ? registry.get(def.type) : undefined;
      if (def && type?.ownerAuthorizedPublish?.(validatedParams.get(node) ?? def.parameters)) continue;
      if (guarded.get(node) !== true) {
        errors.push(`node '${node}' can send or publish something outside Rearvy, so a core.approval node must come before it, on every path, connected through the approval node's 'approved' output. This keeps a person in control of anything that leaves your account.`);
      }
    }
  }

  const mutating = sideEffects.length;
  if (mutating === 0 && triggers.length > 0 && definition.nodes.length > 1) {
    warnings.push("This automation only reads and transforms data. Add a notify, table or tool node if it should do something with the result.");
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    definition,
    triggers,
    sideEffects,
    approvalGates,
  };
}

function describeBlocked(node: FlowNodeDef, params: Record<string, unknown> | undefined) {
  const tool = typeof (params ?? node.parameters).tool === "string" ? ` '${(params ?? node.parameters).tool}'` : "";
  return `${node.type}${tool}`;
}
