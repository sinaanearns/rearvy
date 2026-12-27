import type { ParamSpec } from "./params";
import type { FlowServices } from "./services-types";
import type {
  FlowCounters,
  FlowItem,
  FlowNodeDef,
  FlowRisk,
  FlowRunMode,
} from "./types";

export type NodeCategory = "trigger" | "flow" | "data" | "app" | "ai" | "storage";

export type PauseRequest =
  | { kind: "wait"; resumeAt: string; note: string }
  | { kind: "approval"; prompt: string; preview: unknown; expiresAt: string; digest: string };

export type NodeOutcome =
  | {
      /** Items per output port. A port with no items does not run its branch. */
      outputs: Record<string, FlowItem[]>;
      note?: string;
      /** True when a side effect was described instead of performed (test runs). */
      simulated?: boolean;
    }
  | { pause: PauseRequest };

export type ResumeInput =
  | { kind: "wait" }
  | {
      kind: "approval";
      decision: "approved" | "rejected" | "expired";
      note: string | null;
      decidedAt: string;
      /** Digest recorded when approval was requested; checked against the data now under review. */
      expectedDigest: string | null;
    };

export type RunInfo = {
  id: string;
  flowId: string;
  flowName: string;
  userId: string;
  mode: FlowRunMode;
  /** Test runs describe side effects instead of performing them. */
  dryRun: boolean;
  depth: number;
  triggerNode: string;
  timezone: string;
  originChatId: string | null;
  parentRunId: string | null;
  startedAt: string;
};

export type RunBudgetKind = keyof FlowCounters;

export interface NodeContext {
  node: FlowNodeDef;
  /** Items per input port. */
  inputs: FlowItem[][];
  /** Items on the first input port. */
  items: FlowItem[];
  run: RunInfo;
  services: FlowServices;
  signal: AbortSignal;
  resume?: ResumeInput;
  /** True when every path to this node passes through an approval. */
  guarded: boolean;
  /**
   * The node's parameters for one item, with expressions applied and values
   * validated and coerced against the node's declared parameters.
   */
  params(itemIndex?: number, extraScope?: Record<string, unknown>): Record<string, unknown>;
  /** Resolves expressions in an arbitrary value for one item (no validation). */
  evaluate(value: unknown, itemIndex?: number, extraScope?: Record<string, unknown>): unknown;
  /** Counts work against the run's ceilings; throws once a ceiling is reached. */
  charge(kind: RunBudgetKind, amount?: number): void;
  log(message: string): void;
}

export type NodeRiskContext = {
  classifyTool(name: string): FlowRisk | null;
};

export interface NodeTypeDef {
  type: string;
  label: string;
  category: NodeCategory;
  description: string;
  params: ParamSpec[];
  /** Number of input ports. Triggers have none. */
  inputs: number;
  /** Output port names for these parameters. */
  outputs(params: Record<string, unknown>): string[];
  isTrigger?: boolean;
  /**
   * Highest-impact thing this node can do with these parameters. Used at save
   * time to decide whether a human approval must stand in front of it.
   */
  risk?(params: Record<string, unknown>, context: NodeRiskContext): FlowRisk;
  /**
   * True when this node's publish risk was switched on explicitly by the owner
   * for this node (an AI worker given Full access), so it needs no separate
   * approval step in front of it. It still counts as a side effect: saving it
   * pauses an active automation and activating it needs the owner's yes.
   */
  ownerAuthorizedPublish?(params: Record<string, unknown>): boolean;
  execute(context: NodeContext): Promise<NodeOutcome>;
  /** Completes a node that paused. Defaults to passing the input through. */
  resume?(context: NodeContext): Promise<NodeOutcome>;
  /** Extra checks on literal parameters that a parameter spec cannot express. */
  validate?(params: Record<string, unknown>): string[];
  examples?: Array<{ title: string; parameters: Record<string, unknown> }>;
}
