/**
 * Shared contracts for Rearvy Automations ("flows").
 *
 * A flow is a directed acyclic graph of nodes. Data moves between nodes as
 * arrays of items, so every node processes a whole batch and a branch with no
 * items simply does not run. The definition is plain JSON that Rearvy writes
 * from chat; nothing in it is executable code.
 */

export type FlowItem = {
  json: Record<string, unknown>;
  /**
   * For each upstream node, the position in that node's primary output of the
   * item this one was derived from. It lets `$("Node").item` follow an item
   * back to where it came from, however many nodes it has passed through.
   */
  lineage?: Record<string, number>;
};

/** Mirrors the mission risk classes so one policy vocabulary covers both. */
export type FlowRisk = "read" | "draft" | "write" | "publish" | "blocked";

export type FlowStatus = "draft" | "active" | "paused" | "archived";

export type FlowRunMode =
  | "manual"
  | "test"
  | "schedule"
  | "webhook"
  | "sub_flow"
  | "error"
  | "retry";

export type FlowRunStatus =
  | "queued"
  | "running"
  | "waiting"
  | "success"
  | "failed"
  | "canceled";

export type NodeRunStatus =
  | "pending"
  | "running"
  | "success"
  | "error"
  | "skipped"
  | "disabled"
  | "waiting";

export type FlowNodeSettings = {
  /** A disabled node passes its input straight through. */
  disabled?: boolean;
  retryOnFail?: boolean;
  maxTries?: number;
  waitBetweenTriesMs?: number;
  /**
   * stop: fail the run (default). continue: pass the input on as if the node
   * had succeeded. error_output: route failed items to the node's "error" port.
   */
  onError?: "stop" | "continue" | "error_output";
  /** Emit one empty item when a node would otherwise produce nothing. */
  alwaysOutputData?: boolean;
  /** Process only the first input item. */
  executeOnce?: boolean;
  timeoutMs?: number;
  notes?: string;
};

export type FlowNodeDef = {
  /** Unique within the flow. Expressions and connections refer to it. */
  name: string;
  type: string;
  parameters: Record<string, unknown>;
  settings?: FlowNodeSettings;
};

export type FlowEdgeDef = {
  from: string;
  to: string;
  /** Output port of `from`. Defaults to "main". */
  output?: string;
  /** Input port of `to`, zero-based. Defaults to 0. */
  input?: number;
};

export type FlowSettings = {
  timezone: string;
  /** A flow whose trigger is `trigger.error`; run when this flow fails. */
  errorFlowId: string | null;
  /** Tell the owner in chat when a background run fails. */
  notifyOnFailure: boolean;
  /** Longest a single run may stay active before it is stopped. */
  maxRunSeconds: number;
  /** skip: do not start a scheduled/webhook run while another is active. */
  concurrency: "allow" | "skip";
};

export type FlowDefinition = {
  nodes: FlowNodeDef[];
  connections: FlowEdgeDef[];
  settings: FlowSettings;
};

/** How the automation looks in the Automations page; purely cosmetic. */
export type FlowAppearance = { icon: string | null; color: string | null };

export type FlowRecord = {
  id: string;
  user_id: string;
  name: string;
  description: string;
  status: FlowStatus;
  definition: FlowDefinition;
  /** Increments on every saved change; used for optimistic concurrency. */
  version: number;
  origin_chat_id: string | null;
  /** The planning layer's own account of what it assumed when building this. */
  assumptions: string[];
  confidence_score: number;
  tags: string[];
  appearance?: FlowAppearance;
  /** Per schedule-trigger next fire time, ISO. */
  schedule_state: Record<string, { next_run_at: string; last_slot: string | null }>;
  next_run_at: string | null;
  last_run_at: string | null;
  last_run_status: FlowRunStatus | null;
  run_count: number;
  consecutive_failures: number;
  activated_at: string | null;
  created_at: string;
  updated_at: string;
};

export type NodeRunSummary = {
  status: NodeRunStatus;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  attempts: number;
  /** Item count per output port. */
  output_counts: Record<string, number>;
  input_count: number;
  error: string | null;
  simulated: boolean;
  /** A short human-readable line, never raw data. */
  note: string | null;
};

export type PendingWait = {
  node: string;
  kind: "wait" | "approval";
  resume_at: string | null;
  expires_at: string | null;
  prompt: string | null;
  /** What the owner is being asked to approve; secrets already masked. */
  preview: unknown;
  /** Digest of the items under review, checked again when approval arrives. */
  digest: string | null;
};

export type FlowCounters = {
  nodeExecutions: number;
  httpCalls: number;
  toolCalls: number;
  aiCalls: number;
  notifications: number;
  tableWrites: number;
  /** Serialized size of every node output produced so far. */
  dataBytes: number;
};

export type FlowRunRecord = {
  id: string;
  user_id: string;
  flow_id: string;
  flow_name: string;
  flow_version: number;
  mode: FlowRunMode;
  status: FlowRunStatus;
  trigger_node: string;
  /** Run that started this one (sub-flow, retry or error flow). */
  parent_run_id: string | null;
  depth: number;
  nodes: Record<string, NodeRunSummary>;
  waiting: PendingWait[];
  counters: FlowCounters;
  error: { node: string | null; message: string } | null;
  /** First few items from the last node(s) that produced data. */
  result_preview: unknown;
  /** Set while a worker owns the run. */
  lease_owner: string | null;
  lease_expires_at: string | null;
  /** The earliest moment the scheduler should pick the run up again. */
  resume_at: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  updated_at: string;
};

export type FlowErrorCode =
  | "validation"
  | "expression"
  | "node"
  | "limit"
  | "policy"
  | "timeout"
  | "canceled"
  | "http"
  | "tool"
  | "ai"
  | "storage";

export class FlowError extends Error {
  readonly code: FlowErrorCode;
  readonly node: string | null;
  readonly retryable: boolean;

  constructor(
    code: FlowErrorCode,
    message: string,
    options: { node?: string | null; retryable?: boolean } = {}
  ) {
    super(message);
    this.name = "FlowError";
    this.code = code;
    this.node = options.node ?? null;
    this.retryable = options.retryable ?? false;
  }
}

export class FlowValidationError extends FlowError {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(
      "validation",
      issues.length === 1
        ? issues[0]
        : `${issues.length} problems: ${issues.slice(0, 8).join(" | ")}`
    );
    this.name = "FlowValidationError";
    this.issues = issues;
  }
}
