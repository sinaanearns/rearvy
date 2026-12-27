import assert from "node:assert/strict";
import test from "node:test";

import { computeGuarded, buildGraph, validateDefinition, normalizeDefinition } from "./graph";
import { nodeRegistry } from "./nodes";
import type { FlowRisk } from "./types";

const classify = (name: string): FlowRisk | null =>
  ({ getRevenue: "read", prepareGmailMessage: "draft", saveMemory: "write", sendGmailMessage: "publish", sendSlackMessage: "publish", runTerminalCommand: "blocked" } as Record<string, FlowRisk>)[name] ?? null;

const validate = (nodes: unknown[], connections: unknown[] = [], settings: Record<string, unknown> = {}) =>
  validateDefinition({ nodes, connections, settings }, { registry: nodeRegistry, classifyTool: classify });

const start = { name: "Start", type: "trigger.manual", parameters: {} };

test("a minimal valid automation passes and reports its trigger", () => {
  const report = validate([start, { name: "Tell", type: "app.notify", parameters: { message: "hi" } }], [{ from: "Start", to: "Tell" }]);
  assert.deepEqual(report.errors, []);
  assert.equal(report.ok, true);
  assert.deepEqual(report.triggers, [{ node: "Start", type: "trigger.manual" }]);
});

test("every message names the node and says how to fix the problem", () => {
  const report = validate(
    [start, { name: "Bad", type: "data.set", parameters: { fields: "nope" } }, { name: "Ghost", type: "data.nothing", parameters: {} }, { name: "Orphan", type: "core.noop", parameters: {} }],
    [{ from: "Start", to: "Bad" }]
  );
  assert.ok(report.errors.some((e) => /node 'Bad'.*'fields' must be a list/.test(e)), report.errors.join("\n"));
  assert.ok(report.errors.some((e) => /node 'Ghost': unknown type 'data.nothing'/.test(e)));
  assert.ok(report.errors.some((e) => /node 'Orphan' is not connected/.test(e)));
});

test("unknown parameters are rejected with the list of valid ones", () => {
  const report = validate([start, { name: "Lim", type: "data.limit", parameters: { maxItems: 3, max: 5 } }], [{ from: "Start", to: "Lim" }]);
  assert.match(report.errors.join(" "), /unknown parameter 'max'\. Valid parameters: maxItems, from/);
});

test("a flow needs a trigger", () => {
  const report = validate([{ name: "Only", type: "core.noop", parameters: {} }]);
  assert.match(report.errors.join(" "), /needs at least one trigger/);
});

test("duplicate names are reported", () => {
  const report = validate([start, { name: "Check", type: "core.noop", parameters: {} }, { name: "check", type: "core.noop", parameters: {} }]);
  assert.match(report.errors.join(" "), /Two nodes are named 'check'/);
});

test("bad connections and bad outputs are reported", () => {
  const report = validate(
    [start, { name: "Check", type: "core.if", parameters: { conditions: [{ left: 1, operator: "equals", right: 1 }] } }, { name: "Next", type: "core.noop", parameters: {} }],
    [{ from: "Start", to: "Check" }, { from: "Check", to: "Next", output: "maybe" }, { from: "Nope", to: "Check" }]
  );
  const text = report.errors.join(" | ");
  assert.match(text, /has no output 'maybe'. Its outputs are: true, false/);
  assert.match(text, /no node named 'Nope'/);
});

test("cycles are refused with a hint", () => {
  const report = validate(
    [start, { name: "A", type: "core.noop", parameters: {} }, { name: "B", type: "core.noop", parameters: {} }],
    [{ from: "Start", to: "A" }, { from: "A", to: "B" }, { from: "B", to: "A" }]
  );
  assert.match(report.errors.join(" "), /loops back on itself/);
});

test("expressions must read nodes that run before them", () => {
  const report = validate(
    [start, { name: "A", type: "data.set", parameters: { fields: [{ name: "x", value: "{{ $('B').first().json.v }}" }] } }, { name: "B", type: "core.noop", parameters: {} }],
    [{ from: "Start", to: "A" }, { from: "A", to: "B" }]
  );
  assert.match(report.errors.join(" "), /reads the output of 'B', which does not run before it/);
  const missing = validate(
    [start, { name: "A", type: "data.set", parameters: { fields: [{ name: "x", value: "{{ $('Nobody').first().json.v }}" }] } }],
    [{ from: "Start", to: "A" }]
  );
  assert.match(missing.errors.join(" "), /no node has that name/);
});

test("expression syntax errors are caught at save time with the field path", () => {
  const report = validate([start, { name: "A", type: "data.set", parameters: { fields: [{ name: "x", value: "{{ 1 + }}" }] } }], [{ from: "Start", to: "A" }]);
  assert.match(report.errors.join(" "), /fields\[0\]\.value.*invalid/);
});

test("publishing nodes are only allowed behind an approval on every path", () => {
  const send = { name: "Send", type: "app.tool", parameters: { tool: "sendGmailMessage", arguments: { to: "a@b.com" } } };
  const bare = validate([start, send], [{ from: "Start", to: "Send" }]);
  assert.match(bare.errors.join(" "), /a core\.approval node must come before it/);

  const ask = { name: "Ask", type: "core.approval", parameters: { message: "Send it?" } };
  const gated = validate([start, ask, send], [{ from: "Start", to: "Ask" }, { from: "Ask", to: "Send", output: "approved" }]);
  assert.deepEqual(gated.errors, []);
  assert.deepEqual(gated.approvalGates, ["Ask"]);

  // Wiring the rejected branch into the sender defeats the gate.
  const rejected = validate([start, ask, send], [{ from: "Start", to: "Ask" }, { from: "Ask", to: "Send", output: "rejected" }]);
  assert.match(rejected.errors.join(" "), /approval node must come before it/);

  // A second path around the approval defeats it too.
  const bypass = validate(
    [start, ask, { name: "Mix", type: "core.merge", parameters: { mode: "append" } }, send],
    [{ from: "Start", to: "Ask" }, { from: "Ask", to: "Mix", output: "approved", input: 0 }, { from: "Start", to: "Mix", input: 1 }, { from: "Mix", to: "Send" }]
  );
  assert.match(bypass.errors.join(" "), /approval node must come before it/);
});

test("draft and read tools need no approval; blocked and unknown tools are refused", () => {
  const draft = validate([start, { name: "Draft", type: "app.tool", parameters: { tool: "prepareGmailMessage", arguments: {} } }], [{ from: "Start", to: "Draft" }]);
  assert.deepEqual(draft.errors, []);
  const terminal = validate([start, { name: "Run", type: "app.tool", parameters: { tool: "runTerminalCommand", arguments: {} } }], [{ from: "Start", to: "Run" }]);
  assert.match(terminal.errors.join(" "), /not allowed to do on their own/);
  const unknown = validate([start, { name: "X", type: "app.tool", parameters: { tool: "mysteryTool", arguments: {} } }], [{ from: "Start", to: "X" }]);
  assert.match(unknown.errors.join(" "), /app\.tool 'mysteryTool'/);
  const dynamic = validate([start, { name: "X", type: "app.tool", parameters: { tool: "{{ $json.t }}", arguments: {} } }], [{ from: "Start", to: "X" }]);
  assert.match(dynamic.errors.join(" "), /fixed tool name/);
});

test("side-effecting nodes are listed so the owner can see what activation allows", () => {
  const report = validate(
    [
      start,
      { name: "Remember", type: "app.tool", parameters: { tool: "saveMemory", arguments: {} } },
      { name: "Post", type: "app.http", parameters: { method: "POST", url: "https://example.com/x" } },
      { name: "Look", type: "app.http", parameters: { method: "GET", url: "https://example.com/y" } },
    ],
    [{ from: "Start", to: "Remember" }, { from: "Remember", to: "Post" }, { from: "Post", to: "Look" }]
  );
  assert.deepEqual(report.sideEffects, [{ node: "Remember", risk: "write" }, { node: "Post", risk: "write" }]);
});

test("schedule settings are checked for completeness and cannot use expressions", () => {
  const bad = validate([{ name: "Tick", type: "trigger.schedule", parameters: { mode: "daily" } }]);
  assert.match(bad.errors.join(" "), /daily needs 'time'/);
  const expr = validate([{ name: "Tick", type: "trigger.schedule", parameters: { mode: "daily", time: "{{ $json.t }}" } }]);
  assert.match(expr.errors.join(" "), /cannot use an expression/);
  const ok = validate([{ name: "Tick", type: "trigger.schedule", parameters: { mode: "weekly", days: ["mon", "fri"], time: "09:30" } }]);
  assert.deepEqual(ok.errors, []);
  const cron = validate([{ name: "Tick", type: "trigger.schedule", parameters: { mode: "cron", cron: "61 * * * *" } }]);
  assert.match(cron.errors.join(" "), /cron is invalid/);
});

test("webhook auth requires a stored secret name", () => {
  const report = validate([{ name: "Hook", type: "trigger.webhook", parameters: { auth: "hmac_sha256" } }]);
  assert.match(report.errors.join(" "), /secretName is required/);
});

test("a classifier's categories become its outputs and must be unique", () => {
  const nodes = [start, { name: "Route", type: "ai.classify", parameters: { categories: [{ name: "a" }, { name: "a" }] } }];
  assert.match(validate(nodes, [{ from: "Start", to: "Route" }]).errors.join(" "), /category names must be unique/);
  const good = validate(
    [start, { name: "Route", type: "ai.classify", parameters: { categories: [{ name: "refund" }, { name: "question" }] } }, { name: "R", type: "core.noop", parameters: {} }],
    [{ from: "Start", to: "Route" }, { from: "Route", to: "R", output: "refund" }]
  );
  assert.deepEqual(good.errors, []);
});

test("settings are normalised and a bad timezone is reported", () => {
  const ok = validate([start], [], { timezone: "Europe/London", maxRunSeconds: 5 });
  assert.equal(ok.definition?.settings.timezone, "Europe/London");
  assert.equal(ok.definition?.settings.maxRunSeconds, 10);
  const bad = validate([start], [], { timezone: "Mars/Olympus" });
  assert.match(bad.errors.join(" "), /not a valid IANA timezone/);
});

test("normalizeDefinition defaults ports and rejects malformed input without throwing", () => {
  const n = normalizeDefinition(
    { nodes: [start, { name: "If", type: "core.if", parameters: { conditions: [{ left: 1, operator: "equals", right: 1 }] } }, { name: "T", type: "core.noop", parameters: {} }], connections: [{ from: "If", to: "T" }] },
    nodeRegistry
  );
  assert.equal(n.definition?.connections[0].output, "true");
  assert.equal(n.definition?.connections[0].input, 0);
  assert.deepEqual(normalizeDefinition("nope", nodeRegistry).definition, null);
  assert.ok(normalizeDefinition({ nodes: [{ name: "__proto__", type: "core.noop" }] }, nodeRegistry).errors.length > 0);
  assert.ok(normalizeDefinition({ nodes: [{ name: "x".repeat(200), type: "core.noop" }] }, nodeRegistry).errors.length > 0);
});

test("computeGuarded follows the approved output only", () => {
  const def = normalizeDefinition(
    {
      nodes: [start, { name: "Ask", type: "core.approval", parameters: { message: "ok?" } }, { name: "Yes", type: "core.noop", parameters: {} }, { name: "No", type: "core.noop", parameters: {} }, { name: "After", type: "core.noop", parameters: {} }],
      connections: [{ from: "Start", to: "Ask" }, { from: "Ask", to: "Yes", output: "approved" }, { from: "Ask", to: "No", output: "rejected" }, { from: "Yes", to: "After" }],
    },
    nodeRegistry
  ).definition;
  assert.ok(def);
  const guarded = computeGuarded(buildGraph(def));
  assert.equal(guarded.get("Yes"), true);
  assert.equal(guarded.get("After"), true);
  assert.equal(guarded.get("No"), false);
  assert.equal(guarded.get("Start"), false);
});

test("size and count ceilings are enforced", () => {
  const many = Array.from({ length: 61 }, (_, i) => ({ name: `N${i}`, type: "core.noop", parameters: {} }));
  assert.match(validate([start, ...many]).errors.join(" "), /at most 60 nodes/);
});
