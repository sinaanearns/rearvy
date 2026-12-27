import type { z } from "zod";

import type { FlowItem, FlowRisk } from "./types";

/**
 * Everything a node may touch outside its own inputs. The engine and nodes are
 * written against these interfaces so they can be tested without Firestore,
 * the network or a model, and so production wiring lives in one place.
 */

export type ToolInfo = {
  name: string;
  description: string;
  risk: FlowRisk;
  /** True when the tool itself demands a human decision before it runs. */
  needsApproval: boolean;
};

export interface ToolGateway {
  list(): Promise<ToolInfo[]>;
  describe(name: string): Promise<ToolInfo | null>;
  invoke(name: string, args: Record<string, unknown>, options: { signal: AbortSignal }): Promise<unknown>;
}

export type HttpRequestSpec = {
  method: string;
  url: string;
  headers: Record<string, string>;
  query: Record<string, string>;
  body:
    | { kind: "none" }
    | { kind: "json"; value: unknown }
    | { kind: "form"; value: Record<string, string> }
    | { kind: "text"; value: string; contentType: string };
  timeoutMs: number;
  maxBytes: number;
  followRedirects: boolean;
  responseFormat: "auto" | "json" | "text";
  signal: AbortSignal;
};

export type HttpResult = {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  body: unknown;
  url: string;
  bytes: number;
  durationMs: number;
};

export interface HttpGateway {
  request(spec: HttpRequestSpec): Promise<HttpResult>;
}

export interface AiGateway {
  generateText(request: {
    system?: string;
    prompt: string;
    maxOutputTokens?: number;
    temperature?: number;
    signal: AbortSignal;
  }): Promise<{ text: string; model: string | null }>;
  generateObject<T extends z.ZodTypeAny>(request: {
    system?: string;
    prompt: string;
    schema: T;
    maxOutputTokens?: number;
    temperature?: number;
    signal: AbortSignal;
  }): Promise<{ object: z.infer<T>; model: string | null }>;
}

/**
 * standard: read and research tools, drafts, and the worker's isolated cloud
 * computer. routine: also the routine writes (calendar, notes, files, memory).
 * full: also sending and posting (Gmail, Slack, and apps connected through
 * Composio, Zapier, n8n or another MCP server). No level can spend money,
 * delete data, or change passwords or account settings.
 */
export type AgentAccess = "standard" | "routine" | "full";

export type AgentTaskResult = {
  /** A few words naming the outcome, shown as the run's title. */
  title: string;
  summary: string;
  toolsUsed: string[];
  model: string | null;
};

/** Carries out plain-language instructions with Rearvy's tools, once. */
export interface AgentGateway {
  run(request: {
    instructions: string;
    access: AgentAccess;
    /** Test runs: read-only tools, nothing drafted or changed. */
    readOnly: boolean;
    /** Facts about this run (automation name, time, timezone) for the model. */
    context: string;
    timeoutMs: number;
    signal: AbortSignal;
  }): Promise<AgentTaskResult>;
}

export type NotifyMessage = {
  runId: string;
  flowId: string;
  flowName: string;
  nodeName: string;
  title: string;
  message: string;
  severity: "info" | "success" | "warning";
  /** Stable per run and node so a retried node never posts twice. */
  dedupeKey: string;
  chatId: string | null;
};

export interface NotifyGateway {
  send(message: NotifyMessage): Promise<{ delivered: boolean; chatId: string | null; messageId: string | null }>;
}

export type TableRow = {
  id: string;
  key: string | null;
  data: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};

export type TableFilter = Record<string, unknown>;

export interface TableGateway {
  list(): Promise<Array<{ name: string; rows: number }>>;
  insert(table: string, data: Record<string, unknown>, options?: { key?: string | null }): Promise<TableRow>;
  upsert(table: string, key: string, data: Record<string, unknown>): Promise<{ row: TableRow; created: boolean }>;
  get(table: string, key: string): Promise<TableRow | null>;
  find(
    table: string,
    filter: TableFilter,
    options?: { limit?: number; sortBy?: string; order?: "asc" | "desc" }
  ): Promise<TableRow[]>;
  update(table: string, filter: TableFilter, patch: Record<string, unknown>, options?: { limit?: number }): Promise<number>;
  remove(table: string, filter: TableFilter, options?: { limit?: number }): Promise<number>;
  count(table: string, filter: TableFilter): Promise<number>;
}

export interface StateGateway {
  variables(): Promise<Record<string, unknown>>;
  setVariable(name: string, value: unknown): Promise<void>;
  deleteVariable(name: string): Promise<void>;
  /** For each key, whether this scope has recorded it before. */
  seen(scope: string, keys: string[]): Promise<boolean[]>;
  remember(scope: string, keys: string[]): Promise<void>;
}

/**
 * The deployment-wide outreach suppression list (opted-out addresses). Backed
 * by the same Firestore collection the unsubscribe route and bounce feeds
 * write to, so a node can never bypass an opt-out with different wiring.
 */
export interface SuppressionGateway {
  /** For each address, true when it is suppressed globally or for this campaign. */
  check(emails: string[], campaignTag: string): Promise<boolean[]>;
}

export interface SecretGateway {
  /** Names only; values are never listed. */
  names(): Promise<string[]>;
  /** Returns plaintext for use in one outbound request; never stored in a run. */
  resolve(names: string[]): Promise<Record<string, string>>;
}

export interface SubFlowGateway {
  run(request: {
    flowId: string;
    items: FlowItem[];
    depth: number;
    parentRunId: string;
    dryRun: boolean;
  }): Promise<{ status: string; runId: string; items: FlowItem[]; error: string | null }>;
}

export interface FlowServices {
  now(): Date;
  tools: ToolGateway;
  http: HttpGateway;
  ai: AiGateway;
  agent: AgentGateway;
  notify: NotifyGateway;
  tables: TableGateway;
  state: StateGateway;
  suppression: SuppressionGateway;
  secrets: SecretGateway;
  flows: SubFlowGateway;
}
