import assert from "node:assert/strict";
import test from "node:test";

import { nodeRegistry } from "./nodes";
import { validateDefinition } from "./graph";
import { classifyNativeTool } from "./policy";
import { TEMPLATES, getTemplate } from "./templates";
import { convertN8nWorkflow } from "./n8n-import";
import { describeFlow } from "./outline";
import { EXPRESSION_GUIDE, nodeDetail, nodeIndex } from "./catalog";
import { validateExpressionSyntax } from "./expr";

const classifyTool = (name: string) => classifyNativeTool(name);

test("every template builds a definition that passes full validation", () => {
  assert.ok(TEMPLATES.length >= 10);
  for (const template of TEMPLATES) {
    const defaults = Object.fromEntries(template.inputs.map((i) => [i.name, i.default]));
    const built = template.build(defaults);
    const report = validateDefinition(
      { nodes: built.nodes, connections: built.connections, settings: built.settings },
      { registry: nodeRegistry, classifyTool }
    );
    assert.deepEqual(report.errors, [], `${template.id}: ${report.errors.join(" | ")}`);
    assert.ok(report.triggers.length >= 1, `${template.id} has a trigger`);
    assert.ok(built.assumptions.length >= 1, `${template.id} states its assumptions`);
  }
});

test("template ids are unique and lookups work", () => {
  const ids = TEMPLATES.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(getTemplate("daily-revenue-digest")?.name, "Daily revenue digest");
  assert.equal(getTemplate("nope"), null);
});

test("templates take their inputs: time, timezone and thresholds appear in the graph", () => {
  const built = getTemplate("low-stock-alert")!.build({ threshold: 3, time: "06:15", timezone: "Europe/London" });
  const schedule = built.nodes[0] as { parameters: { time: string } };
  assert.equal(schedule.parameters.time, "06:15");
  assert.equal(built.settings.timezone, "Europe/London");
  assert.match(JSON.stringify(built.nodes), /"threshold":3/);
});

test("the approval template really is gated, and the inbox template never sends", () => {
  const slack = getTemplate("approved-slack-message")!.build({ channel: "C123" });
  assert.ok(slack.nodes.some((n) => (n as { type: string }).type === "core.approval"));
  const inbox = getTemplate("inbox-triage-drafts")!.build({});
  assert.ok(!JSON.stringify(inbox).includes("sendGmailMessage"));
  assert.ok(JSON.stringify(inbox).includes("prepareGmailMessage"));
});

test("template expressions are all syntactically valid", () => {
  for (const template of TEMPLATES) {
    const built = template.build({});
    assert.deepEqual(validateExpressionSyntax(built.nodes), [], template.id);
  }
});

test("the catalog index covers every node and details document every parameter", () => {
  const index = nodeIndex(nodeRegistry);
  const total = Object.values(index).reduce((sum, list) => sum + list.length, 0);
  assert.equal(total, nodeRegistry.list().length);
  assert.ok(total >= 40, `expected a broad palette, got ${total}`);
  const detail = nodeDetail(nodeRegistry, "app.http")!;
  assert.ok(detail.parameters.some((p) => p.name === "url" && p.required));
  assert.ok(detail.examples.length > 0);
  assert.equal(nodeDetail(nodeRegistry, "nope.nope"), null);
  for (const type of nodeRegistry.list()) {
    assert.ok(type.description.length > 30, `${type.type} needs a real description`);
    for (const param of type.params) assert.ok(param.description.length > 3, `${type.type}.${param.name} needs a description`);
  }
  assert.match(EXPRESSION_GUIDE, /\$trigger/);
});

test("every node example is itself a valid parameter set", () => {
  for (const type of nodeRegistry.list()) {
    for (const example of type.examples ?? []) {
      // Examples of publish-risk nodes must be gated exactly as the engine
      // requires: behind an approval node, through its 'approved' output.
      const risk = type.risk ? type.risk(example.parameters, { classifyTool: () => null }) : "read";
      const gated = risk === "publish" && type.ownerAuthorizedPublish?.(example.parameters) !== true;
      const lead: unknown[] = type.isTrigger
        ? []
        : gated
          ? [
              { name: "Start", type: "trigger.manual", parameters: {} },
              { name: "Approve", type: "core.approval", parameters: { message: "Send it?" } },
            ]
          : [{ name: "Start", type: "trigger.manual", parameters: {} }];
      const nodes: unknown[] = [...lead, { name: "N", type: type.type, parameters: example.parameters }];
      const connections: unknown[] = type.isTrigger
        ? []
        : gated
          ? [
              { from: "Start", to: "Approve" },
              { from: "Approve", to: "N", output: "approved" },
            ]
          : [{ from: "Start", to: "N" }];
      const report = validateDefinition(
        { nodes, connections, settings: { timezone: "UTC" } },
        { registry: nodeRegistry, classifyTool: (n) => (n === "searchWeb" || n === "getRevenue" ? "read" : n === "prepareGmailMessage" ? "draft" : null) }
      );
      assert.deepEqual(report.errors, [], `${type.type} / ${example.title}: ${report.errors.join(" | ")}`);
    }
  }
});

test("describeFlow produces numbered steps and a Mermaid diagram", () => {
  const built = getTemplate("competitor-price-watch")!.build({});
  const report = validateDefinition({ nodes: built.nodes, connections: built.connections, settings: built.settings }, { registry: nodeRegistry, classifyTool });
  const outline = describeFlow(report.definition!, nodeRegistry);
  assert.match(outline.steps[0], /^1\. Every day — Schedule trigger/);
  assert.ok(outline.steps.some((s) => /Changed\?.*→\s+Tell me \(true\)/.test(s)), outline.steps.join("\n"));
  assert.match(outline.mermaid, /^flowchart TD/);
  assert.match(outline.mermaid, /-->\|true\|/);
});

// ------------------------------------------------------------------ n8n

const n8nWorkflow = {
  name: "Order alerts",
  nodes: [
    { id: "1", name: "Every 15 min", type: "n8n-nodes-base.scheduleTrigger", typeVersion: 1.2, position: [0, 0], parameters: { rule: { interval: [{ field: "minutes", minutesInterval: 15 }] } } },
    { id: "2", name: "Get orders", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: [200, 0], parameters: { method: "GET", url: "https://shop.example.com/api/orders", sendQuery: true, queryParameters: { parameters: [{ name: "status", value: "open" }] }, authentication: "genericCredentialType" }, retryOnFail: true, maxTries: 4 },
    { id: "3", name: "Big order?", type: "n8n-nodes-base.if", typeVersion: 2, position: [400, 0], parameters: { conditions: { combinator: "and", conditions: [{ leftValue: "={{ $json.total }}", rightValue: 500, operator: { type: "number", operation: "gt" } }] } } },
    { id: "4", name: "Mark VIP", type: "n8n-nodes-base.set", typeVersion: 3.4, position: [600, -100], parameters: { assignments: { assignments: [{ name: "tier", value: "vip", type: "string" }, { name: "stamp", value: "={{ $now.toFormat('yyyy-MM-dd') }}", type: "string" }] }, includeOtherFields: true } },
    { id: "5", name: "Tell team", type: "n8n-nodes-base.slack", typeVersion: 2.2, position: [800, -100], parameters: { resource: "message", operation: "post", channelId: { value: "C42" }, text: "=VIP order {{ $json.id }}" } },
    { id: "6", name: "Custom code", type: "n8n-nodes-base.code", typeVersion: 2, position: [600, 100], parameters: { jsCode: "return items;" } },
    { id: "7", name: "Wait a bit", type: "n8n-nodes-base.wait", typeVersion: 1.1, position: [800, 100], parameters: { amount: 2, unit: "hours" } },
  ],
  connections: {
    "Every 15 min": { main: [[{ node: "Get orders", type: "main", index: 0 }]] },
    "Get orders": { main: [[{ node: "Big order?", type: "main", index: 0 }]] },
    "Big order?": { main: [[{ node: "Mark VIP", type: "main", index: 0 }], [{ node: "Custom code", type: "main", index: 0 }]] },
    "Mark VIP": { main: [[{ node: "Tell team", type: "main", index: 0 }]] },
    "Custom code": { main: [[{ node: "Wait a bit", type: "main", index: 0 }]] },
  },
  settings: { timezone: "Europe/Paris" },
  pinData: { "Get orders": [{ json: { id: 1 } }] },
};

test("an n8n export converts to a definition that validates, with honest reporting", () => {
  const result = convertN8nWorkflow(n8nWorkflow);
  assert.ok(!("error" in result));
  if ("error" in result) return;
  assert.equal(result.name, "Order alerts");
  assert.equal(result.settings.timezone, "Europe/Paris");
  assert.equal(result.report.total, 7);
  assert.equal(result.report.converted, 6);
  assert.deepEqual(result.report.unsupported.map((u) => u.type), ["code"]);
  assert.ok(result.report.warnings.some((w) => /credentials are not imported/.test(w)));
  assert.ok(result.report.warnings.some((w) => /Pinned test data/.test(w)));

  const types = Object.fromEntries(result.nodes.map((n) => [n.name as string, n.type as string]));
  assert.equal(types["Every 15 min"], "trigger.schedule");
  assert.equal(types["Get orders"], "app.http");
  assert.equal(types["Big order?"], "core.if");
  assert.equal(types["Custom code"], "core.stop_error", "unsupported nodes fail loudly instead of being skipped");
  assert.equal(types["Approve Tell team"], "core.approval", "a publishing node is put behind an approval");

  const httpNode = result.nodes.find((n) => n.name === "Get orders") as { parameters: Record<string, unknown>; settings: Record<string, unknown> };
  assert.deepEqual(httpNode.parameters.query, { status: "open" });
  assert.equal(httpNode.settings.retryOnFail, true);
  assert.equal(httpNode.settings.maxTries, 4);
  const setNode = result.nodes.find((n) => n.name === "Mark VIP") as { parameters: { fields: Array<{ value: string }> } };
  assert.equal(setNode.parameters.fields[1].value, "{{ $now.format('yyyy-MM-dd') }}");

  const falseEdge = result.connections.find((c) => c.from === "Big order?" && c.to === "Custom code");
  assert.equal(falseEdge?.output, "false");
  const gated = result.connections.find((c) => c.to === "Tell team");
  assert.equal(gated?.from, "Approve Tell team");
  assert.equal(gated?.output, "approved");

  const report = validateDefinition(
    { nodes: result.nodes, connections: result.connections, settings: result.settings },
    { registry: nodeRegistry, classifyTool }
  );
  assert.deepEqual(report.errors, []);
});

test("n8n literal text containing braces is escaped, and bad input is rejected", () => {
  const result = convertN8nWorkflow({
    name: "Braces",
    nodes: [
      { name: "Manual", type: "n8n-nodes-base.manualTrigger", parameters: {} },
      { name: "Set", type: "n8n-nodes-base.set", typeVersion: 3, parameters: { assignments: { assignments: [{ name: "t", value: "literal {{ not code }}", type: "string" }] } } },
    ],
    connections: { Manual: { main: [[{ node: "Set", index: 0 }]] } },
  });
  assert.ok(!("error" in result));
  if ("error" in result) return;
  const set = result.nodes.find((n) => n.name === "Set") as { parameters: { fields: Array<{ value: string }> } };
  assert.equal(set.parameters.fields[0].value, "literal \\{{ not code }}");
  assert.deepEqual(convertN8nWorkflow("nope"), { error: "That is not an n8n workflow export: it needs a 'nodes' list." });
  assert.ok("error" in convertN8nWorkflow({ nodes: "x" }));
});

test("awkward n8n node names are cleaned and expression references follow", () => {
  const result = convertN8nWorkflow({
    name: "Names",
    nodes: [
      { name: "Start \"now\"", type: "n8n-nodes-base.manualTrigger", parameters: {} },
      { name: "Read [data]", type: "n8n-nodes-base.set", typeVersion: 3, parameters: { assignments: { assignments: [{ name: "a", value: "1", type: "number" }] } } },
      { name: "Use", type: "n8n-nodes-base.set", typeVersion: 3, parameters: { assignments: { assignments: [{ name: "b", value: "={{ $('Read [data]').item.json.a }}", type: "number" }] } } },
    ],
    connections: { "Start \"now\"": { main: [[{ node: "Read [data]", index: 0 }]] }, "Read [data]": { main: [[{ node: "Use", index: 0 }]] } },
  });
  assert.ok(!("error" in result));
  if ("error" in result) return;
  const report = validateDefinition({ nodes: result.nodes, connections: result.connections, settings: result.settings }, { registry: nodeRegistry, classifyTool });
  assert.deepEqual(report.errors, []);
  assert.ok(result.nodes.some((n) => n.name === "Read data"));
});
