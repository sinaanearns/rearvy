import type { z } from "zod";

import { emptyCheckpoint, executeFlow, type EngineParams, type EngineResult } from "./engine";
import { nodeRegistry } from "./nodes";
import type { RunInfo } from "./node-types";
import type {
  AgentTaskResult,
  FlowServices,
  HttpRequestSpec,
  HttpResult,
  TableRow,
  ToolInfo,
} from "./services-types";
import { normalizeSettings, validateDefinition } from "./graph";
import type { FlowDefinition, FlowItem, FlowRisk } from "./types";

/** In-memory services for tests: no network, Firestore or model. */
export type FakeCalls = {
  tools: Array<{ name: string; args: Record<string, unknown> }>;
  http: HttpRequestSpec[];
  notifications: Array<{ title: string; message: string; dedupeKey: string }>;
  ai: Array<{ prompt: string }>;
  agent: Array<{ instructions: string; access: string; readOnly: boolean }>;
  subFlows: Array<{ flowId: string; depth: number; dryRun: boolean }>;
};

export type FakeOptions = {
  tools?: Record<string, { risk: FlowRisk; needsApproval?: boolean; result?: unknown | ((args: Record<string, unknown>) => unknown) }>;
  http?: (spec: HttpRequestSpec) => Partial<HttpResult> | Promise<Partial<HttpResult>>;
  ai?: { text?: (prompt: string) => string; object?: (prompt: string) => unknown };
  agent?: (instructions: string) => Partial<AgentTaskResult>;
  secrets?: Record<string, string>;
  /** Addresses the outreach suppression list reports as opted out; prefix "tag:email" scopes to a campaign. */
  suppressedEmails?: string[];
  variables?: Record<string, unknown>;
  now?: Date;
  subFlow?: (request: { flowId: string; items: FlowItem[] }) => { status: string; items: FlowItem[]; error?: string | null };
};

export function createFakeServices(options: FakeOptions = {}) {
  const calls: FakeCalls = { tools: [], http: [], notifications: [], ai: [], agent: [], subFlows: [] };
  const tables = new Map<string, Map<string, TableRow>>();
  const seen = new Map<string, Set<string>>();
  const variables: Record<string, unknown> = { ...(options.variables ?? {}) };
  let counter = 0;
  const now = () => options.now ?? new Date("2026-10-02T10:00:00.000Z");

  const toolInfo = (name: string): ToolInfo | null => {
    const spec = options.tools?.[name];
    return spec ? { name, description: `${name} tool`, risk: spec.risk, needsApproval: spec.needsApproval === true } : null;
  };

  const rowStore = (table: string) => {
    if (!tables.has(table)) tables.set(table, new Map());
    return tables.get(table) as Map<string, TableRow>;
  };
  const matches = (row: TableRow, filter: Record<string, unknown>) =>
    Object.entries(filter).every(([k, v]) => JSON.stringify(row.data[k]) === JSON.stringify(v));

  const services: FlowServices = {
    now,
    tools: {
      list: async () => Object.keys(options.tools ?? {}).map((n) => toolInfo(n) as ToolInfo),
      describe: async (name) => toolInfo(name),
      invoke: async (name, args) => {
        calls.tools.push({ name, args });
        const result = options.tools?.[name]?.result;
        return typeof result === "function" ? (result as (a: Record<string, unknown>) => unknown)(args) : result ?? { ok: true };
      },
    },
    http: {
      request: async (spec) => {
        calls.http.push(spec);
        const partial = options.http ? await options.http(spec) : {};
        return { status: 200, ok: true, headers: {}, body: { ok: true }, url: spec.url, bytes: 10, durationMs: 1, ...partial };
      },
    },
    ai: {
      generateText: async ({ prompt }) => {
        calls.ai.push({ prompt });
        return { text: options.ai?.text ? options.ai.text(prompt) : "generated text", model: "fake" };
      },
      generateObject: async <T extends z.ZodTypeAny>({ prompt, schema }: { prompt: string; schema: T }) => {
        calls.ai.push({ prompt });
        const object = options.ai?.object ? options.ai.object(prompt) : {};
        return { object: schema.parse(object) as z.infer<T>, model: "fake" };
      },
    },
    agent: {
      run: async ({ instructions, access, readOnly }) => {
        calls.agent.push({ instructions, access, readOnly });
        return { title: "Agent ran", summary: "Did the work.", toolsUsed: [], model: "fake", ...(options.agent?.(instructions) ?? {}) };
      },
    },
    notify: {
      send: async (message) => {
        calls.notifications.push({ title: message.title, message: message.message, dedupeKey: message.dedupeKey });
        return { delivered: true, chatId: "chat_1", messageId: `msg_${calls.notifications.length}` };
      },
    },
    tables: {
      list: async () => [...tables.entries()].map(([name, rows]) => ({ name, rows: rows.size })),
      insert: async (table, data, opts) => {
        const rows = rowStore(table);
        const id = `row_${++counter}`;
        if (opts?.key && [...rows.values()].some((r) => r.key === opts.key)) throw new Error(`Duplicate key ${opts.key}`);
        const row: TableRow = { id, key: opts?.key ?? null, data, createdAt: now().toISOString(), updatedAt: now().toISOString() };
        rows.set(id, row);
        return row;
      },
      upsert: async (table, key, data) => {
        const rows = rowStore(table);
        const existing = [...rows.values()].find((r) => r.key === key);
        if (existing) {
          existing.data = { ...existing.data, ...data };
          existing.updatedAt = now().toISOString();
          return { row: existing, created: false };
        }
        const row: TableRow = { id: `row_${++counter}`, key, data, createdAt: now().toISOString(), updatedAt: now().toISOString() };
        rows.set(row.id, row);
        return { row, created: true };
      },
      get: async (table, key) => [...rowStore(table).values()].find((r) => r.key === key) ?? null,
      find: async (table, filter, opts) => {
        let rows = [...rowStore(table).values()].filter((r) => matches(r, filter));
        if (opts?.sortBy) {
          const field = opts.sortBy;
          rows = rows.sort((a, b) => String(a.data[field] ?? "").localeCompare(String(b.data[field] ?? "")));
          if (opts.order === "desc") rows.reverse();
        }
        return rows.slice(0, opts?.limit ?? 100);
      },
      update: async (table, filter, patch, opts) => {
        const rows = [...rowStore(table).values()].filter((r) => matches(r, filter)).slice(0, opts?.limit ?? 100);
        rows.forEach((r) => { r.data = { ...r.data, ...patch }; });
        return rows.length;
      },
      remove: async (table, filter, opts) => {
        const rows = [...rowStore(table).values()].filter((r) => matches(r, filter)).slice(0, opts?.limit ?? 100);
        rows.forEach((r) => rowStore(table).delete(r.id));
        return rows.length;
      },
      count: async (table, filter) => [...rowStore(table).values()].filter((r) => matches(r, filter)).length,
    },
    state: {
      variables: async () => ({ ...variables }),
      setVariable: async (name, value) => { variables[name] = value; },
      deleteVariable: async (name) => { delete variables[name]; },
      seen: async (scope, keys) => keys.map((k) => seen.get(scope)?.has(k) === true),
      remember: async (scope, keys) => {
        const set = seen.get(scope) ?? new Set<string>();
        keys.forEach((k) => set.add(k));
        seen.set(scope, set);
      },
    },
    suppression: {
      check: async (emails, campaignTag) => {
        const suppressed = new Set(options.suppressedEmails ?? []);
        return emails.map((raw) => {
          const email = raw.trim().toLowerCase();
          return suppressed.has(email) || suppressed.has(`*:${email}`) || suppressed.has(`${campaignTag}:${email}`);
        });
      },
    },
    secrets: {
      names: async () => Object.keys(options.secrets ?? {}),
      resolve: async (names) => Object.fromEntries(names.filter((n) => options.secrets?.[n] !== undefined).map((n) => [n, options.secrets?.[n] as string])),
    },
    flows: {
      run: async ({ flowId, items, depth, dryRun }) => {
        calls.subFlows.push({ flowId, depth, dryRun });
        const result = options.subFlow?.({ flowId, items }) ?? { status: "success", items };
        return { status: result.status, runId: "child_run", items: result.items, error: result.error ?? null };
      },
    },
  };
  return { services, calls, tables, variables };
}

export function runInfo(overrides: Partial<RunInfo> = {}): RunInfo {
  return {
    id: "run_1",
    flowId: "flow_1",
    flowName: "Test flow",
    userId: "user_1",
    mode: "manual",
    dryRun: false,
    depth: 0,
    triggerNode: "Start",
    timezone: "UTC",
    originChatId: null,
    parentRunId: null,
    startedAt: "2026-10-02T10:00:00.000Z",
    ...overrides,
  };
}

/** Builds a validated definition, failing the test with the validator's messages. */
export function buildDefinition(
  nodes: unknown[],
  connections: unknown[] = [],
  options: { classifyTool?: (name: string) => FlowRisk | null; settings?: Record<string, unknown> } = {}
): FlowDefinition {
  const report = validateDefinition(
    { nodes, connections, settings: { timezone: "UTC", ...(options.settings ?? {}) } },
    { registry: nodeRegistry, classifyTool: options.classifyTool }
  );
  if (!report.ok || !report.definition) throw new Error(`Invalid test definition: ${report.errors.join(" | ")}`);
  return report.definition;
}

export async function runDefinition(
  definition: FlowDefinition,
  config: {
    services?: ReturnType<typeof createFakeServices>;
    items?: FlowItem[];
    dryRun?: boolean;
    triggerNode?: string;
    resumes?: EngineParams["resumes"];
    checkpoint?: EngineParams["checkpoint"];
    deadline?: number;
    fake?: FakeOptions;
    hooks?: EngineParams["hooks"];
  } = {}
): Promise<EngineResult & { fake: ReturnType<typeof createFakeServices> }> {
  const fake = config.services ?? createFakeServices(config.fake);
  const trigger = config.triggerNode ?? definition.nodes.find((n) => n.type.startsWith("trigger."))?.name ?? "Start";
  const result = await executeFlow({
    definition,
    registry: nodeRegistry,
    services: fake.services,
    run: runInfo({ dryRun: config.dryRun === true, triggerNode: trigger, timezone: definition.settings.timezone }),
    triggerNode: trigger,
    triggerItems: config.items ?? [],
    deadline: config.deadline ?? Date.now() + 30_000,
    checkpoint: config.checkpoint,
    resumes: config.resumes,
    hooks: config.hooks,
    variables: fake.variables,
  });
  return { ...result, fake };
}

export const manual = (name = "Start", sampleData: Record<string, unknown> = {}) => ({
  name,
  type: "trigger.manual",
  parameters: { sampleData },
});

export { emptyCheckpoint, normalizeSettings };
