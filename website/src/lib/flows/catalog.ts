import { describeParams, type ParamDoc } from "./params";
import type { NodeRegistry } from "./registry";
import type { NodeCategory } from "./node-types";

/**
 * What Rearvy reads to learn how to build automations. It is generated from
 * the node registry, so the documentation can never drift from the code.
 */

export const CATEGORY_ORDER: NodeCategory[] = ["trigger", "flow", "data", "app", "ai", "storage"];

const CATEGORY_LABELS: Record<NodeCategory, string> = {
  trigger: "Triggers: what starts an automation",
  flow: "Flow control: branch, merge, wait, ask for approval, call another automation",
  data: "Data: reshape, filter, sort, group, convert text, numbers, dates, CSV, HTML, JSON",
  app: "Apps and the web: Rearvy tools, HTTP requests, chat notifications",
  ai: "AI: write, extract, classify, summarize, judge sentiment, run an AI worker on instructions",
  storage: "Memory: data tables and variables that persist between runs",
};

export type NodeIndexEntry = {
  type: string;
  label: string;
  category: NodeCategory;
  summary: string;
  inputs: number;
  outputs: string[];
};

function firstSentence(text: string): string {
  const match = /^(.+?[.!?])(\s|$)/.exec(text.trim());
  return (match ? match[1] : text).slice(0, 220);
}

function defaultOutputs(type: { outputs(params: Record<string, unknown>): string[] }): string[] {
  try {
    return type.outputs({});
  } catch {
    return ["main"];
  }
}

export function nodeIndex(registry: NodeRegistry): Record<NodeCategory, NodeIndexEntry[]> {
  const out = Object.fromEntries(CATEGORY_ORDER.map((c) => [c, [] as NodeIndexEntry[]])) as Record<NodeCategory, NodeIndexEntry[]>;
  for (const type of registry.list()) {
    out[type.category].push({
      type: type.type,
      label: type.label,
      category: type.category,
      summary: firstSentence(type.description),
      inputs: type.inputs,
      outputs: defaultOutputs(type),
    });
  }
  return out;
}

export type NodeDetail = {
  type: string;
  label: string;
  category: NodeCategory;
  description: string;
  isTrigger: boolean;
  inputs: number;
  outputs: string[];
  outputsNote: string;
  parameters: ParamDoc[];
  examples: Array<{ title: string; parameters: Record<string, unknown> }>;
  settings: string;
};

export const NODE_SETTINGS_HELP =
  "Any node also accepts settings: { disabled, retryOnFail, maxTries (1-5), waitBetweenTriesMs, onError: stop|continue|error_output, alwaysOutputData, executeOnce, timeoutMs, notes }. onError=error_output adds an 'error' output carrying the failed items with _error { message, node }.";

export function nodeDetail(registry: NodeRegistry, typeName: string): NodeDetail | null {
  const type = registry.get(typeName);
  if (!type) return null;
  const outputs = defaultOutputs(type);
  const dynamic = type.type === "core.switch" || type.type === "ai.classify" || type.type === "core.filter";
  return {
    type: type.type,
    label: type.label,
    category: type.category,
    description: type.description,
    isTrigger: type.isTrigger === true,
    inputs: type.inputs,
    outputs,
    outputsNote: dynamic ? "The output names depend on the parameters you give (see the description)." : "These are the exact output names to use in connections.",
    parameters: describeParams(type.params),
    examples: type.examples ?? [],
    settings: NODE_SETTINGS_HELP,
  };
}

export function categoryLabel(category: NodeCategory) {
  return CATEGORY_LABELS[category];
}

export const CONCEPTS_GUIDE = `
HOW AUTOMATIONS WORK
- An automation is a graph of nodes joined by connections. It always starts at a trigger node (trigger.manual, trigger.schedule, trigger.webhook, trigger.sub_flow, trigger.error).
- Data moves as a list of items; each item is a JSON object. Every node processes the whole list, so you never write a loop: "Edit fields" changes every item, "If" sends each item down true or false, and a branch that gets no items simply does not run.
- Connections are { from, to, output?, input? }. 'output' is the source node's output name (default: its first, e.g. "true" for core.if, "main" for most). 'input' is the target's input number (only core.merge and data.compare have two).
- Automations are acyclic: no loops back. Use batches, split-out, aggregate, or another automation (core.sub_flow) instead.
- Reading data: inside any text parameter, {{ expression }} is replaced by its value. {{ $json.price }} is the current item's field; {{ $("Fetch orders").first().json.total }} reads another node; {{ $trigger.body.email }} is what started the run.
- A run can wait (core.wait) or stop for your approval (core.approval) and continue later; the state is saved.
- Sending or publishing anything outside Rearvy (an email, a Slack message, a connector write) is only allowed behind a core.approval node, wired through its 'approved' output. Drafts, reads, notifications to the owner, table writes and HTTP GETs need no approval.
- Test first: testAutomation runs the whole graph but only performs reads; every write, send and HTTP POST is described instead of done. Then activate with setAutomationActive.
- Limits: 60 nodes, 1,000 items per node, 400 KB of output per node, 60 HTTP calls, 60 tool calls and 12 AI calls per run. Free accounts: 3 active automations; Pro: 30.
`.trim();

export const EXPRESSION_GUIDE = `
EXPRESSIONS  ({{ ... }} inside any text parameter)
Plain text with {{ expr }} becomes text; a parameter that is exactly one {{ expr }} keeps its type (number, list, object). Write \\{{ to print braces literally.

Variables
  $json              current item's data            $json.customer.email, $json["first name"]
  $input.all()/first()/last()   items entering this node (each is { json })
  $("Node Name").first().json / .all() / .last() / .item.json   another node's output ($("Node").item follows the matching item)
  $node["Node Name"].json                           older style, same idea
  $trigger           data that started the run      $trigger.body, $trigger.timestamp
  $vars              the automation's variables     $vars.lastTotal
  $index             position of the current item   $workflow.name, $run.mode, $run.id
  $now, $today       current date/time (timezone-aware dates)

Operators: + - * / % **  == != === !== < > <= >=  && || ??  ! ?:  a?.b  \`template \${x}\`  [1,2]  {a: 1}  x => x.y
There is no assignment, no loops, no "new", no access to anything outside the data above.

Text:    .toLowerCase() .toUpperCase() .trim() .split(",") .replace("a","b") .replace(/x/g,"y") .includes("x") .startsWith("x") .slice(0,5) .padStart(5,"0") .toTitleCase() .extractEmail() .extractUrl() .stripTags() .toNumber() .base64Encode() .hash("sha256")
Lists:   .map(x => x.id) .filter(x => x.n > 1) .find(...) .some(...) .every(...) .reduce((a,x) => a + x.n, 0) .join(", ") .length .first() .last() .unique() .compact() .sum() .average() .min() .max() .pluck("id") .sortBy("price","desc") .groupBy("type") .chunk(10) .includes(x) .flat()
Objects: .keys() .values() .pick("a","b") .omit("a") .merge({x:1}) .get("a.b.c","default") .hasKey("a") .isEmpty()
Numbers: .round(2) .toFixed(2) .floor() .ceil() .abs() .format()   Math.max/min/round/floor/abs/pow  Number("5")  parseFloat("1.5")
Dates:   $now.plus({ days: 1 }) .minus({ hours: 2 }) .startOf("day") .endOf("month") .format("yyyy-MM-dd HH:mm") .toISO() .diff($date("2026-01-01"), "days") .toZone("Asia/Tokyo") .weekday .year .month .isBefore(x)
         $date("2026-10-02") parses a date; $today.minus({ days: 1 }).format("yyyy-MM-dd") is yesterday
Helpers: $if(cond, a, b)  $ifEmpty(value, fallback)  $isEmpty(x)  $min(a,b)  $max(a,b)  $uuid()  JSON.stringify(x)  JSON.parse(s)
Secrets: {{ $secrets.NAME }} works only inside HTTP request and Crypto nodes, for secrets saved with automationSecrets.

Examples
  {{ $json.items.filter(i => i.stock < 5).map(i => i.name).join(", ") }}
  {{ $json.total > 1000 ? "big" : "normal" }}
  Order {{ $json.id }} for {{ $json.customer.name.toTitleCase() }} ({{ $json.total.toFixed(2) }})
`.trim();
