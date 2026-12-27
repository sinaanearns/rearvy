import assert from "node:assert/strict";
import test from "node:test";

import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import {
  applyPatch,
  archiveAutomation,
  catalog,
  createAutomationContext,
  editAutomation,
  getAutomation,
  getRuns,
  importN8n,
  listAutomations,
  manageSecrets,
  manageTables,
  pendingApprovals,
  resolveApproval,
  restoreVersion,
  rotateWebhook,
  runAutomation,
  runNeedsApproval,
  saveAutomation,
  setActive,
  testAutomation,
  useTemplate,
  type AutomationContext,
  type SaveResult,
} from "./api";
import { classifyNativeTool } from "./policy";
import { FlowRunner } from "./runner";
import { createFakeServices, type FakeOptions } from "./test-support";
import type { FlowRisk } from "./types";

const edge = (from: string, to: string, output?: string, input?: number) => ({ from, to, ...(output ? { output } : {}), ...(input !== undefined ? { input } : {}) });

function setup(options: { pro?: boolean; fake?: FakeOptions; userId?: string } = {}) {
  const mem = new InMemoryFirestore();
  const db = mem.asFirestore();
  const fake = createFakeServices(options.fake);
  const userId = options.userId ?? "user_1";
  const runner = new FlowRunner({
    db,
    isPro: async () => options.pro !== false,
    createServices: ({ subFlows }) => ({ ...fake.services, flows: subFlows }),
    notify: () => ({ send: async () => ({ delivered: true, chatId: "c", messageId: "m" }) }),
  });
  const classify = async () => (name: string): FlowRisk | null => classifyNativeTool(name);
  const ctx: AutomationContext = createAutomationContext(db, userId, "chat_1", {
    runner,
    classify,
    isPro: async () => options.pro !== false,
    baseUrl: "https://app.test",
  });
  return { mem, db, fake, ctx, runner };
}

const simple = {
  nodes: [
    { name: "Start", type: "trigger.manual", parameters: { sampleData: { n: 2 } } },
    { name: "Double", type: "data.math", parameters: { operation: "multiply", field: "n", operand: 2 } },
  ],
  connections: [edge("Start", "Double")],
};

function ok(result: SaveResult) {
  assert.ok(result.saved, result.saved ? "" : result.errors.join(" | "));
  return result as Extract<SaveResult, { saved: true }>;
}

test("an invalid definition is refused with every problem listed and nothing is saved", async () => {
  const { ctx } = setup();
  const result = await saveAutomation(ctx, { name: "Bad", nodes: [{ name: "A", type: "core.noop", parameters: {} }], connections: [] });
  assert.equal(result.saved, false);
  assert.ok(!result.saved && result.errors.some((e) => /needs at least one trigger/.test(e)));
  assert.equal((await listAutomations(ctx)).count, 0);
  const unnamed = await saveAutomation(ctx, { ...simple });
  assert.ok(!unnamed.saved && /needs a name/.test(unnamed.errors[0]));
});

test("saving creates a draft with an outline, a diagram and a plain account of what it does", async () => {
  const { ctx } = setup();
  const saved = ok(await saveAutomation(ctx, { name: "Doubler", description: "Doubles a number", ...simple, assumptions: ["n is a number"], confidenceScore: 0.8, tags: ["Math", "math"] }));
  assert.equal(saved.created, true);
  assert.equal(saved.status, "draft");
  assert.equal(saved.version, 1);
  assert.match(saved.outline[0], /1\. Start — Manual trigger/);
  assert.match(saved.diagram, /^flowchart TD/);
  assert.match(saved.next, /Saved as a draft/);
  const full = await getAutomation(ctx, saved.id, { includeDefinition: true });
  assert.deepEqual(full.assumptions, ["n is a number"]);
  assert.equal(full.confidenceScore, 0.8);
  assert.deepEqual(full.tags, ["math"]);
  assert.equal(full.validation.ok, true);
  assert.equal(full.definition?.nodes.length, 2);
});

test("automations are private to their owner", async () => {
  const a = setup({ userId: "alice" });
  const saved = ok(await saveAutomation(a.ctx, { name: "Mine", ...simple }));
  const b = createAutomationContext(a.db, "bob", null, { runner: a.runner, classify: a.ctx.classify, isPro: async () => true });
  await assert.rejects(getAutomation(b, saved.id), /no automation with id/);
  await assert.rejects(runAutomation(b, saved.id), /no automation with id/);
  await assert.rejects(setActive(b, saved.id, true), /no automation with id/);
  assert.equal((await listAutomations(b)).count, 0);
});

test("edits apply as a patch, bump the version and keep history that can be restored", async () => {
  const { ctx } = setup();
  const saved = ok(await saveAutomation(ctx, { name: "Doubler", ...simple }));
  const edited = ok(await editAutomation(ctx, {
    id: saved.id,
    operations: [
      { op: "updateNode", name: "Double", parameters: { operand: 10 } },
      { op: "addNode", node: { name: "Tell", type: "app.notify", parameters: { message: "n={{ $json.n }}" } } },
      { op: "connect", from: "Double", to: "Tell" },
    ],
    expectedVersion: 1,
  }));
  assert.equal(edited.version, 2);
  assert.equal(edited.outline.length, 3);

  const stale = await editAutomation(ctx, { id: saved.id, operations: [], expectedVersion: 1 });
  assert.ok(!stale.saved && /now at version 2/.test(stale.errors[0]));

  const restored = ok(await restoreVersion(ctx, saved.id, 1));
  assert.equal(restored.version, 3);
  assert.equal(restored.outline.length, 2);
  assert.equal((await getAutomation(ctx, saved.id)).versions.length, 3);
});

test("patch operations report mistakes instead of silently doing nothing", () => {
  const definition = { nodes: simple.nodes, connections: simple.connections, settings: { timezone: "UTC", errorFlowId: null, notifyOnFailure: true, maxRunSeconds: 900, concurrency: "allow" as const } };
  const result = applyPatch(definition, [
    { op: "updateNode", name: "Nope", parameters: {} },
    { op: "removeNode", name: "Ghost" },
    { op: "addNode", node: { name: "Start", type: "core.noop" } },
    { op: "disconnect", from: "Start", to: "Nope" },
  ]);
  assert.equal(result.errors.length, 4);
  const renamed = applyPatch(definition, [{ op: "updateNode", name: "Double", newName: "Times two" }]);
  assert.deepEqual((renamed.definition as { connections: Array<{ to: string }> }).connections[0].to, "Times two");
  const removed = applyPatch(definition, [{ op: "removeNode", name: "Double" }]);
  assert.equal((removed.definition as { connections: unknown[] }).connections.length, 0);
});

test("activating needs a valid automation, sets the schedule and respects plan limits", async () => {
  const { ctx } = setup();
  const scheduled = ok(await saveAutomation(ctx, {
    name: "Tick",
    nodes: [{ name: "Tick", type: "trigger.schedule", parameters: { mode: "interval", everyMinutes: 4 } }, { name: "Tell", type: "app.notify", parameters: { message: "hi" } }],
    connections: [edge("Tick", "Tell")],
  }));
  await assert.rejects(setActive(ctx, scheduled.id, true), /minimum of 5 minutes/);

  const good = ok(await saveAutomation(ctx, {
    name: "Daily",
    nodes: [{ name: "Daily", type: "trigger.schedule", parameters: { mode: "daily", time: "09:00" } }, { name: "Tell", type: "app.notify", parameters: { message: "hi" } }],
    connections: [edge("Daily", "Tell")],
    settings: { timezone: "Europe/London" },
  }));
  const active = await setActive(ctx, good.id, true);
  assert.equal(active.status, "active");
  assert.ok(active.nextRunAt);
  assert.match(String(active.triggers?.[0]), /every day at 09:00 \(Europe\/London\)/);
  assert.ok(active.whatItDoes?.some((l) => /posts a message in your Rearvy chat/.test(l)));

  // Every account has enterprise access, so a fourth active automation is allowed (the cap is 30).
  for (const name of ["B", "C"]) {
    const extra = ok(await saveAutomation(ctx, { name, nodes: [{ name: "T", type: "trigger.schedule", parameters: { mode: "daily", time: "10:00" } }, { name: "N", type: "core.noop", parameters: {} }], connections: [edge("T", "N")] }));
    await setActive(ctx, extra.id, true);
  }
  const fourth = ok(await saveAutomation(ctx, { name: "D", nodes: [{ name: "T", type: "trigger.schedule", parameters: { mode: "daily", time: "11:00" } }, { name: "N", type: "core.noop", parameters: {} }], connections: [edge("T", "N")] }));
  assert.equal((await setActive(ctx, fourth.id, true)).status, "active");

  const paused = await setActive(ctx, good.id, false);
  assert.equal(paused.status, "paused");
  assert.match(paused.message, /will not run on its own/);
  const listed = await listAutomations(ctx);
  assert.equal(listed.activeCount, 3);
});

test("editing an active automation to add a new action pauses it until it is approved again", async () => {
  const { ctx } = setup();
  const saved = ok(await saveAutomation(ctx, {
    name: "Reporter",
    nodes: [{ name: "Daily", type: "trigger.schedule", parameters: { mode: "daily", time: "09:00" } }, { name: "Tell", type: "app.notify", parameters: { message: "hi" } }],
    connections: [edge("Daily", "Tell")],
  }));
  await setActive(ctx, saved.id, true);

  const harmless = ok(await editAutomation(ctx, { id: saved.id, operations: [{ op: "updateNode", name: "Tell", parameters: { message: "hello" } }] }));
  assert.equal(harmless.status, "active");
  assert.equal(harmless.pausedBecauseActionsChanged, false);

  const risky = ok(await editAutomation(ctx, {
    id: saved.id,
    operations: [
      { op: "addNode", node: { name: "Post", type: "app.http", parameters: { method: "POST", url: "https://example.com/hook" } } },
      { op: "connect", from: "Tell", to: "Post" },
    ],
  }));
  assert.equal(risky.status, "paused");
  assert.equal(risky.pausedBecauseActionsChanged, true);
  assert.match(risky.next, /paused/);
  assert.match(risky.whatItDoes.join(" "), /HTTP POST request to https:\/\/example\.com\/hook/);
});

test("webhook URLs are issued once on activation, work for rotation, and are removed with the node", async () => {
  const { ctx, db } = setup();
  const saved = ok(await saveAutomation(ctx, {
    name: "Hook",
    nodes: [{ name: "Hook", type: "trigger.webhook", parameters: { method: "POST" } }, { name: "Tell", type: "app.notify", parameters: { message: "got {{ $json.body.x }}" } }],
    connections: [edge("Hook", "Tell")],
  }));
  const activated = await setActive(ctx, saved.id, true);
  assert.equal(activated.webhookUrls.length, 1);
  assert.match(activated.webhookUrls[0].url, /^https:\/\/app\.test\/api\/flows\/hooks\/[A-Za-z0-9_-]{32}$/);
  assert.match(String(activated.note), /shown only now/);

  const again = await setActive(ctx, saved.id, true);
  assert.equal(again.webhookUrls.length, 0, "an existing URL is not re-issued");

  const rotated = await rotateWebhook(ctx, saved.id, "Hook");
  assert.notEqual(rotated.url, activated.webhookUrls[0].url);
  const token = rotated.url.split("/").pop() as string;
  const { lookupWebhook } = await import("./store");
  assert.ok(await lookupWebhook(db, token));
  assert.equal(await lookupWebhook(db, (activated.webhookUrls[0].url.split("/").pop() as string)), null, "the old URL stops working");
  await assert.rejects(rotateWebhook(ctx, saved.id, "Tell"), /not a webhook trigger/);

  const info = await getAutomation(ctx, saved.id);
  assert.equal(info.webhooks.length, 1);
  assert.ok(!JSON.stringify(info).includes(token), "a token is never shown again");
});

test("a test run describes side effects and a real run performs them", async () => {
  const { ctx, fake } = setup();
  const saved = ok(await saveAutomation(ctx, {
    name: "Poster",
    nodes: [
      { name: "Start", type: "trigger.manual", parameters: { sampleData: { n: 1 } } },
      { name: "Post", type: "app.http", parameters: { method: "POST", url: "https://example.com/x", bodyType: "json", body: { n: "{{ $json.n }}" } } },
    ],
    connections: [edge("Start", "Post")],
  }));
  assert.equal(await runNeedsApproval(ctx, saved.id), true);
  const tested = await testAutomation(ctx, saved.id);
  assert.equal(tested.test, true);
  assert.equal(tested.status, "success");
  assert.equal(fake.calls.http.length, 0);
  assert.equal(tested.steps.find((s) => s.node === "Post")?.simulated, true);
  assert.match(tested.next, /safe test/);

  const real = await runAutomation(ctx, saved.id, { input: { n: 7 } });
  assert.equal(real.status, "success");
  assert.equal(fake.calls.http.length, 1);
  assert.deepEqual(fake.calls.http[0].body, { kind: "json", value: { n: 7 } });
  assert.equal(await runNeedsApproval(ctx, "missing"), false);
});

test("approvals pause a run, show what is being decided and resume on a decision", async () => {
  const { ctx } = setup({ fake: { tools: { sendSlackMessage: { risk: "publish", result: { ok: true } } } } });
  const saved = ok(await saveAutomation(ctx, {
    name: "Slack with approval",
    nodes: [
      { name: "Start", type: "trigger.manual", parameters: { sampleData: { text: "Launch day!" } } },
      { name: "Ask", type: "core.approval", parameters: { message: "Post '{{ $json.text }}' to Slack?" } },
      { name: "Post", type: "app.tool", parameters: { tool: "sendSlackMessage", arguments: { channel: "C1", text: "{{ $json.text }}" } } },
    ],
    connections: [edge("Start", "Ask"), edge("Ask", "Post", "approved")],
  }));
  const run = await runAutomation(ctx, saved.id);
  assert.equal(run.status, "waiting");
  assert.equal(run.waiting[0].prompt, "Post 'Launch day!' to Slack?");
  assert.match(run.next, /resolveAutomationApproval/);
  const pending = await pendingApprovals(ctx);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].runId, run.runId);

  const done = await resolveApproval(ctx, { runId: run.runId, decision: "approved" });
  assert.equal(done.status, "success");
  assert.equal((await pendingApprovals(ctx)).length, 0);
  await assert.rejects(resolveApproval(ctx, { runId: run.runId, decision: "approved" }), /not waiting for an approval/);
  await assert.rejects(resolveApproval(ctx, { runId: "nope", decision: "approved" }), /no run/);
});

test("run history lists runs and shows a step's stored output on request", async () => {
  const { ctx } = setup();
  const saved = ok(await saveAutomation(ctx, { name: "Doubler", ...simple }));
  const a = await runAutomation(ctx, saved.id);
  await testAutomation(ctx, saved.id);
  const list = await getRuns(ctx, { automationId: saved.id });
  assert.equal(list.count, 2);
  const detail = await getRuns(ctx, { runId: a.runId, node: "Double" });
  assert.deepEqual((detail as { nodeOutput: Record<string, { sample: unknown[] }> }).nodeOutput.main.sample, [{ n: 4 }]);
  assert.equal((detail as { steps: unknown[] }).steps.length, 2);
  await assert.rejects(getRuns(ctx, { runId: "missing" }), /no run/);
});

test("archiving stops everything and keeps history", async () => {
  const { ctx } = setup();
  const saved = ok(await saveAutomation(ctx, { name: "Old", ...simple }));
  await runAutomation(ctx, saved.id);
  const archived = await archiveAutomation(ctx, saved.id);
  assert.equal(archived.status, "archived");
  assert.equal((await listAutomations(ctx)).count, 0);
  assert.equal((await listAutomations(ctx, { includeArchived: true })).count, 1);
  assert.equal((await getRuns(ctx, { automationId: saved.id })).count, 1);
  await assert.rejects(setActive(ctx, saved.id, true), /archived/);
  const edit = await saveAutomation(ctx, { id: saved.id, ...simple });
  assert.ok(!edit.saved && /archived/.test(edit.errors[0]));
});

test("secrets are stored encrypted, never listed back, and validated", async () => {
  process.env.INTEGRATION_ENCRYPTION_KEY = "a".repeat(64);
  const { ctx, mem } = setup();
  const set = await manageSecrets(ctx, { action: "set", name: "SHOP_KEY", value: "sk_live_123456" });
  assert.deepEqual({ stored: set.stored, created: (set as { created: boolean }).created, use: (set as { use: string }).use }, { stored: true, created: true, use: "{{ $secrets.SHOP_KEY }}" });
  const listed = await manageSecrets(ctx, { action: "list" });
  assert.ok(!JSON.stringify(listed).includes("sk_live_123456"));
  assert.deepEqual((listed as { secrets: Array<{ name: string }> }).secrets.map((s) => s.name), ["SHOP_KEY"]);
  const stored = mem.read("flow_secrets", "user_1__SHOP_KEY");
  assert.ok(stored, "the secret is stored");
  assert.ok(!JSON.stringify(stored).includes("sk_live_123456"), "the value is not stored in plain text");
  assert.match(String(stored?.ciphertext), /^[0-9a-f]+:[0-9a-f]{32}$/);
  await assert.rejects(manageSecrets(ctx, { action: "set", name: "bad name", value: "x" }), /Give the secret a name/);
  await assert.rejects(manageSecrets(ctx, { action: "set", name: "OK_NAME" }), /value is required/);
  assert.deepEqual(await manageSecrets(ctx, { action: "delete", name: "SHOP_KEY" }), { deleted: true, name: "SHOP_KEY" });
  assert.deepEqual(await manageSecrets(ctx, { action: "delete", name: "SHOP_KEY" }), { deleted: false, name: "SHOP_KEY" });
});

test("data tables can be inspected and maintained from chat", async () => {
  const { ctx } = setup();
  await manageTables(ctx, { action: "upsert", table: "leads", key: "a@x.com", data: { status: "new" } });
  await manageTables(ctx, { action: "upsert", table: "leads", key: "b@x.com", data: { status: "won" } });
  assert.deepEqual((await manageTables(ctx, { action: "list" })).tables, [{ name: "leads", rows: 2 }]);
  const rows = await manageTables(ctx, { action: "rows", table: "leads", filter: { status: "new" } });
  assert.equal(rows.count, 1);
  assert.equal((await manageTables(ctx, { action: "count", table: "leads" })).count, 2);
  assert.equal((await manageTables(ctx, { action: "delete_rows", table: "leads", filter: { status: "won" } })).deleted, 1);
  await assert.rejects(manageTables(ctx, { action: "upsert", table: "leads" }), /needs a key and data/);
  await assert.rejects(manageTables(ctx, { action: "rows" }), /table name is required/);
});

test("templates become saved drafts, and n8n workflows import with a report", async () => {
  const { ctx } = setup();
  const fromTemplate = ok(await useTemplate(ctx, { templateId: "daily-revenue-digest", values: { time: "08:30", timezone: "Europe/Paris" } }));
  assert.equal(fromTemplate.status, "draft");
  assert.equal(fromTemplate.summary.name, "Daily revenue digest");
  assert.match(fromTemplate.summary.triggers[0], /at 08:30 \(Europe\/Paris\)/);
  await assert.rejects(useTemplate(ctx, { templateId: "nope" }), /no template/);

  const imported = await importN8n(ctx, {
    workflow: JSON.stringify({
      name: "Imported",
      nodes: [
        { name: "Go", type: "n8n-nodes-base.manualTrigger", parameters: {} },
        { name: "Mark", type: "n8n-nodes-base.set", typeVersion: 3, parameters: { assignments: { assignments: [{ name: "a", value: "1", type: "number" }] } } },
        { name: "Script", type: "n8n-nodes-base.code", parameters: { jsCode: "return items" } },
      ],
      connections: { Go: { main: [[{ node: "Mark", index: 0 }]] }, Mark: { main: [[{ node: "Script", index: 0 }]] } },
    }),
  });
  assert.equal(imported.conversion.unsupported.length, 1);
  assert.ok("saved" in imported && imported.saved);
  const draft = await listAutomations(ctx, { status: "draft" });
  assert.equal(draft.count, 2);
  await assert.rejects(importN8n(ctx, { workflow: "not json" }), /not valid JSON/);
  await assert.rejects(importN8n(ctx, { workflow: { nope: 1 } }), /not an n8n workflow/);
});

test("the catalog answers each topic and rejects unknown nodes with suggestions", async () => {
  const { ctx } = setup();
  const overview = await catalog(ctx, {});
  assert.match((overview as { guide: string }).guide, /HOW AUTOMATIONS WORK/);
  assert.ok(Object.keys((overview as { nodeTypes: object }).nodeTypes).length >= 6);
  const detail = await catalog(ctx, { topic: "node", node: "core.if" });
  assert.deepEqual((detail as { outputs: string[] }).outputs, ["true", "false"]);
  assert.match(((await catalog(ctx, { topic: "expressions" })) as { guide: string }).guide, /\$json/);
  const templates = await catalog(ctx, { topic: "templates" });
  assert.ok((templates as { templates: unknown[] }).templates.length >= 10);
  assert.equal(((await catalog(ctx, { topic: "templates", templateId: "uptime-check" })) as { id: string }).id, "uptime-check");
  const limits = await catalog(ctx, { topic: "limits" });
  assert.equal((limits as { plan: { activeFlows: number } }).plan.activeFlows, 30);
  await assert.rejects(catalog(ctx, { topic: "node", node: "app.htp" }), /Unknown node type/);
  const search = await catalog(ctx, { search: "csv" });
  assert.ok(JSON.stringify(search).includes("data.csv"));
});
