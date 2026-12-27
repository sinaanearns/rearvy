import { FlowDate } from "../datetime";
import { digestJson, previewItems } from "../json";
import { FLOW_LIMITS } from "../limits";
import type { NodeContext, NodeTypeDef } from "../node-types";
import { p } from "../params";
import { FlowError, type FlowItem } from "../types";
import { conditionsSpec, evaluateConditions, type Condition } from "./conditions";
import { derive, getPath, simulatedEffect, toText } from "./helpers";

function readConditions(params: Record<string, unknown>) {
  return {
    conditions: (params.conditions ?? []) as Condition[],
    combinator: (params.combinator === "or" ? "or" : "and") as "and" | "or",
  };
}

export const ifNode: NodeTypeDef = {
  type: "core.if",
  label: "If",
  category: "flow",
  description:
    "Splits items into two branches. Items that satisfy the conditions leave through 'true'; the rest leave through 'false'. A branch with no items does not run.",
  params: conditionsSpec(),
  inputs: 1,
  outputs: () => ["true", "false"],
  async execute(ctx) {
    const yes: FlowItem[] = [];
    const no: FlowItem[] = [];
    ctx.items.forEach((item, index) => {
      const { conditions, combinator } = readConditions(ctx.params(index));
      (evaluateConditions(conditions, combinator) ? yes : no).push(item);
    });
    return { outputs: { true: yes, false: no }, note: `${yes.length} true, ${no.length} false` };
  },
  examples: [
    {
      title: "Order over 100",
      parameters: { conditions: [{ left: "{{ $json.total }}", operator: "gt", right: 100 }] },
    },
  ],
};

export const filterNode: NodeTypeDef = {
  type: "core.filter",
  label: "Filter",
  category: "flow",
  description:
    "Keeps only the items that satisfy the conditions. Set keepDiscarded to also get the removed items on a 'discarded' output.",
  params: [...conditionsSpec(), p.bool("keepDiscarded", "Also output the removed items on 'discarded'.", { default: false })],
  inputs: 1,
  outputs: (params) => (params.keepDiscarded === true ? ["main", "discarded"] : ["main"]),
  async execute(ctx) {
    const kept: FlowItem[] = [];
    const dropped: FlowItem[] = [];
    ctx.items.forEach((item, index) => {
      const { conditions, combinator } = readConditions(ctx.params(index));
      (evaluateConditions(conditions, combinator) ? kept : dropped).push(item);
    });
    const outputs: Record<string, FlowItem[]> = { main: kept };
    if (ctx.params(0).keepDiscarded === true) outputs.discarded = dropped;
    return { outputs, note: `Kept ${kept.length} of ${ctx.items.length}` };
  },
};

type SwitchRule = { name?: string; conditions: Condition[]; combinator?: "and" | "or" };

function rulePorts(params: Record<string, unknown>): string[] {
  const rules = Array.isArray(params.rules) ? (params.rules as SwitchRule[]) : [];
  const used = new Set<string>();
  const ports = rules.map((rule, index) => {
    let base = (typeof rule?.name === "string" && rule.name.trim() ? rule.name.trim() : `rule_${index + 1}`).slice(0, 60);
    if (used.has(base) || base === "fallback") base = `${base}_${index + 1}`;
    used.add(base);
    return base;
  });
  if (params.fallback !== false) ports.push("fallback");
  return ports;
}

export const switchNode: NodeTypeDef = {
  type: "core.switch",
  label: "Switch",
  category: "flow",
  description:
    "Routes each item to the first rule it satisfies (or to every rule it satisfies when allMatching is true). Each rule is an output named after the rule's 'name', or rule_1, rule_2... Items matching nothing go to 'fallback'.",
  params: [
    p.list(
      "rules",
      "Rules in priority order. Each has an optional name (becomes the output name) and conditions.",
      p.obj("rule", "One routing rule", [
        p.str("name", "Output name for this rule, e.g. \"vip\"."),
        ...conditionsSpec(),
      ]),
      { required: true, min: 1, max: 10 }
    ),
    p.bool("fallback", "Send items that match no rule to a 'fallback' output.", { default: true }),
    p.bool("allMatching", "Send an item to every rule it matches instead of only the first.", { default: false }),
  ],
  inputs: 1,
  outputs: (params) => rulePorts(params),
  async execute(ctx) {
    const base = ctx.params(0);
    const ports = rulePorts(base);
    const out: Record<string, FlowItem[]> = Object.fromEntries(ports.map((port) => [port, []]));
    const allMatching = base.allMatching === true;
    ctx.items.forEach((item, index) => {
      const rules = (ctx.params(index).rules ?? []) as SwitchRule[];
      let matched = false;
      for (let r = 0; r < rules.length; r += 1) {
        const rule = rules[r];
        if (evaluateConditions(rule.conditions ?? [], rule.combinator === "or" ? "or" : "and")) {
          out[ports[r]].push(item);
          matched = true;
          if (!allMatching) break;
        }
      }
      if (!matched && out.fallback) out.fallback.push(item);
    });
    return { outputs: out };
  },
};

function mergeJson(a: Record<string, unknown>, b: Record<string, unknown>, prefer: "input1" | "input2") {
  return prefer === "input2" ? { ...a, ...b } : { ...b, ...a };
}

export const mergeNode: NodeTypeDef = {
  type: "core.merge",
  label: "Merge",
  category: "flow",
  description:
    "Combines the items from two branches (input 0 and input 1). Modes: append (all items of both), combine_by_position (item 1 with item 1, ...), combine_by_key (join on a field), cross_join (every pair), choose_input (pass one input on). The node waits until both branches have finished; a branch that sent nothing counts as empty.",
  params: [
    p.oneOf("mode", ["append", "combine_by_position", "combine_by_key", "cross_join", "choose_input"], "How to combine the inputs.", { default: "append" }),
    p.str("key1", "For combine_by_key: field in input 0 to join on."),
    p.str("key2", "For combine_by_key: field in input 1 to join on (defaults to key1)."),
    p.oneOf("joinType", ["inner", "left", "outer"], "For combine_by_key: inner keeps matches only, left keeps all of input 0, outer keeps everything.", { default: "inner" }),
    p.oneOf("prefer", ["input1", "input2"], "When both items have the same field, which value wins.", { default: "input2" }),
    p.bool("includeUnpaired", "For combine_by_position: keep leftover items when the inputs differ in length.", { default: false }),
    p.num("input", "For choose_input: 1 or 2.", { min: 1, max: 2, default: 1 }),
  ],
  inputs: 2,
  outputs: () => ["main"],
  validate: (params) => {
    const issues: string[] = [];
    if (params.mode === "combine_by_key" && !params.key1) issues.push("combine_by_key needs key1.");
    return issues;
  },
  async execute(ctx) {
    const params = ctx.params(0);
    const a = ctx.inputs[0] ?? [];
    const b = ctx.inputs[1] ?? [];
    const prefer = params.prefer === "input1" ? "input1" : "input2";
    const mode = String(params.mode ?? "append");
    let out: FlowItem[] = [];
    if (mode === "append") {
      out = [...a, ...b];
    } else if (mode === "choose_input") {
      out = Number(params.input) === 2 ? b : a;
    } else if (mode === "combine_by_position") {
      const length = params.includeUnpaired === true ? Math.max(a.length, b.length) : Math.min(a.length, b.length);
      for (let i = 0; i < length; i += 1) {
        out.push(derive(a[i] ?? b[i], mergeJson(a[i]?.json ?? {}, b[i]?.json ?? {}, prefer)));
      }
    } else if (mode === "cross_join") {
      if (a.length * b.length > FLOW_LIMITS.maxItemsPerNode) {
        throw new FlowError("limit", `cross_join would create ${a.length * b.length} items; the limit is ${FLOW_LIMITS.maxItemsPerNode}.`);
      }
      for (const x of a) for (const y of b) out.push(derive(x, mergeJson(x.json, y.json, prefer)));
    } else {
      const key1 = String(params.key1);
      const key2 = String(params.key2 || params.key1);
      const index = new Map<string, FlowItem[]>();
      for (const y of b) {
        const k = toText(getPath(y.json, key2));
        index.set(k, [...(index.get(k) ?? []), y]);
      }
      const used = new Set<FlowItem>();
      for (const x of a) {
        const matches = index.get(toText(getPath(x.json, key1))) ?? [];
        if (matches.length === 0) {
          if (params.joinType === "left" || params.joinType === "outer") out.push(x);
          continue;
        }
        for (const y of matches) {
          used.add(y);
          out.push(derive(x, mergeJson(x.json, y.json, prefer)));
        }
      }
      if (params.joinType === "outer") out.push(...b.filter((y) => !used.has(y)));
    }
    return { outputs: { main: out }, note: `${out.length} merged items` };
  },
};

function durationMs(amount: number, unit: string): number {
  const factor: Record<string, number> = { seconds: 1000, minutes: 60_000, hours: 3_600_000, days: 86_400_000 };
  return amount * (factor[unit] ?? 1000);
}

export const waitNode: NodeTypeDef = {
  type: "core.wait",
  label: "Wait",
  category: "flow",
  description:
    "Pauses the run for a duration or until a date/time, then continues with the same items. Short waits (a few seconds) happen immediately; longer ones park the run and the scheduler resumes it. Maximum 7 days. Test runs skip the wait.",
  params: [
    p.oneOf("mode", ["duration", "until"], "Wait for an amount of time, or until a date.", { default: "duration" }),
    p.num("amount", "For duration: how long.", { min: 0, default: 1 }),
    p.oneOf("unit", ["seconds", "minutes", "hours", "days"], "For duration: the unit.", { default: "minutes" }),
    p.str("until", "For until: a date/time such as \"2026-11-01T09:00:00Z\" or an expression like {{ $json.dueDate }}."),
  ],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    const params = ctx.params(0);
    let ms: number;
    if (params.mode === "until") {
      const target = FlowDate.from(params.until, ctx.run.timezone);
      if (!target) throw new FlowError("node", `'until' is not a recognizable date: ${toText(params.until).slice(0, 60)}`);
      ms = target.ms - ctx.services.now().getTime();
    } else {
      ms = durationMs(Number(params.amount ?? 0), String(params.unit ?? "minutes"));
    }
    if (ms > FLOW_LIMITS.maxWaitMs) throw new FlowError("validation", "A wait can be at most 7 days.");
    if (simulatedEffect(ctx)) {
      return { outputs: { main: ctx.items }, simulated: true, note: `Test run: skipped a wait of ${Math.max(0, Math.round(ms / 1000))}s.` };
    }
    if (ms <= 0) return { outputs: { main: ctx.items } };
    if (ms <= 5_000) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms);
        ctx.signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
      });
      return { outputs: { main: ctx.items } };
    }
    const resumeAt = new Date(ctx.services.now().getTime() + ms).toISOString();
    return { pause: { kind: "wait", resumeAt, note: `Waiting until ${resumeAt}` } };
  },
  examples: [{ title: "Wait two days", parameters: { mode: "duration", amount: 2, unit: "days" } }],
};

export const approvalNode: NodeTypeDef = {
  type: "core.approval",
  label: "Ask for approval",
  category: "flow",
  description:
    "Stops the run and asks the owner, in chat, to approve or reject what is about to happen. Items leave through 'approved' or 'rejected' (a request that expires after expiresInHours counts as rejected). Put this directly before anything that sends or publishes outside Rearvy; such nodes are only allowed behind an approval. In test runs it approves automatically.",
  params: [
    p.str("message", "What the owner is being asked, in plain words. Can use {{ expressions }}, e.g. \"Send this reply to {{ $json.email }}?\".", { required: true, max: 600 }),
    p.list("showFields", "Optional field names to show in the review. Leave empty to show the whole item.", p.str("field", "A field name"), { default: [] }),
    p.num("expiresInHours", "Hours before an unanswered request is treated as rejected.", { min: 1, max: 168, default: 24 }),
  ],
  inputs: 1,
  outputs: () => ["approved", "rejected"],
  async execute(ctx) {
    const params = ctx.params(0);
    if (simulatedEffect(ctx)) {
      return { outputs: { approved: ctx.items, rejected: [] }, simulated: true, note: "Test run: approved automatically." };
    }
    const fields = Array.isArray(params.showFields) ? (params.showFields as string[]).filter(Boolean) : [];
    const shown = ctx.items.slice(0, 5).map((item) =>
      fields.length > 0 ? Object.fromEntries(fields.map((f) => [f, getPath(item.json, f)])) : item.json
    );
    const expiresAt = new Date(ctx.services.now().getTime() + Math.min(Number(params.expiresInHours ?? 24), 168) * 3_600_000).toISOString();
    return {
      pause: {
        kind: "approval",
        prompt: toText(params.message).slice(0, 600),
        preview: { items: previewItems(shown.map((json) => ({ json: json as Record<string, unknown> })), 5), total: ctx.items.length },
        expiresAt,
        digest: digestJson(ctx.items.map((item) => item.json)),
      },
    };
  },
  async resume(ctx: NodeContext) {
    const resume = ctx.resume;
    if (!resume || resume.kind !== "approval") return { outputs: { approved: [], rejected: ctx.items } };
    const tag = (items: FlowItem[]): FlowItem[] =>
      items.map((item) => derive(item, { ...item.json, _approval: { decision: resume.decision, note: resume.note, decidedAt: resume.decidedAt } }));
    if (resume.decision === "approved") {
      if (resume.expectedDigest && resume.expectedDigest !== digestJson(ctx.items.map((item) => item.json))) {
        throw new FlowError("policy", "The data under review changed after approval was requested, so it was not applied. Run the automation again.");
      }
      return { outputs: { approved: ctx.items, rejected: [] }, note: "Approved." };
    }
    return { outputs: { approved: [], rejected: tag(ctx.items) }, note: resume.decision === "expired" ? "Approval request expired." : "Rejected." };
  },
};

export const stopAndErrorNode: NodeTypeDef = {
  type: "core.stop_error",
  label: "Stop and fail",
  category: "flow",
  description: "Ends the run with an error and a message. Use it on a branch that should never happen, so failures are loud and reach the owner.",
  params: [p.str("message", "The error message. Can use {{ expressions }}.", { required: true, max: 400 })],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    throw new FlowError("node", toText(ctx.params(0).message) || "Stopped by the automation.", { node: ctx.node.name });
  },
};

export const noopNode: NodeTypeDef = {
  type: "core.noop",
  label: "No operation",
  category: "flow",
  description: "Passes its items through unchanged. Useful as a named join point or to leave a branch intentionally empty.",
  params: [],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    return { outputs: { main: ctx.items } };
  },
};

export const subFlowNode: NodeTypeDef = {
  type: "core.sub_flow",
  label: "Run another automation",
  category: "flow",
  description:
    "Runs another automation (one that has a trigger.sub_flow node) with these items and waits for its result, which becomes this node's output. The child must finish without pausing for approval or a long wait. Nesting is limited to 3 levels. In test runs the child runs as a test too.",
  params: [
    p.str("flowId", "The id of the automation to run, as shown by listAutomations.", { required: true }),
    p.oneOf("mode", ["once", "each"], "once: one child run with all items. each: one child run per item (at most 20).", { default: "once" }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  risk: () => "write",
  async execute(ctx) {
    const params = ctx.params(0);
    const depth = ctx.run.depth + 1;
    if (depth > FLOW_LIMITS.maxSubFlowDepth) {
      throw new FlowError("limit", `Automations can be nested at most ${FLOW_LIMITS.maxSubFlowDepth} levels deep.`);
    }
    const flowId = String(params.flowId);
    if (flowId === ctx.run.flowId) throw new FlowError("validation", "An automation cannot call itself.");
    const batches: FlowItem[][] = params.mode === "each" ? ctx.items.map((item) => [item]) : [ctx.items];
    if (batches.length > 20) throw new FlowError("limit", "Run another automation can be used for at most 20 items at a time.");
    const out: FlowItem[] = [];
    for (const batch of batches) {
      ctx.charge("nodeExecutions");
      const result = await ctx.services.flows.run({
        flowId,
        items: batch,
        depth,
        parentRunId: ctx.run.id,
        dryRun: ctx.run.dryRun,
      });
      if (result.status !== "success") {
        throw new FlowError(
          "node",
          result.error
            ? `The called automation ${result.status === "waiting" ? "needs a pause (approval or long wait), which sub-flows cannot do" : "failed"}: ${result.error}`
            : `The called automation ended with status ${result.status}.`
        );
      }
      out.push(...result.items);
    }
    return { outputs: { main: out }, note: `${batches.length} child run${batches.length === 1 ? "" : "s"}` };
  },
};

export const FLOW_NODES: NodeTypeDef[] = [
  ifNode,
  filterNode,
  switchNode,
  mergeNode,
  waitNode,
  approvalNode,
  stopAndErrorNode,
  noopNode,
  subFlowNode,
];
