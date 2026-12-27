import assert from "node:assert/strict";
import test from "node:test";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { stepCountIs, streamText, tool, type ToolSet } from "ai";
import { z } from "zod";
import { createDeferredTools, shouldDeferTools } from "./deferred-tools.ts";

test("the real SDK sends one discovery schema, then executes only a discovered original tool", async () => {
  let executions = 0;
  const authorized: ToolSet = Object.fromEntries(Array.from({ length: 103 }, (_, index) => [
    `unrelated${index}`, tool({ description: "Large unrelated schema ".repeat(500), inputSchema: z.object({}) }),
  ]));
  authorized.getCurrentDate = tool({
    description: "Get the current date and day of week",
    inputSchema: z.object({}),
    execute: async () => { executions++; return { date: "2026-10-02" }; },
  });
  const requests: { tools: { function: { name: string } }[]; messages: unknown[] }[] = [];
  const provider = createOpenAICompatible({
    name: "test", baseURL: "https://test.invalid/v1",
    fetch: async (_input, init) => {
      requests.push(JSON.parse(String(init?.body)));
      const index = requests.length;
      const delta = index === 1
        ? { tool_calls: [{ index: 0, id: "discover", type: "function", function: { name: "findAvailableTools", arguments: JSON.stringify({ toolNames: ["getCurrentDate"] }) } }] }
        : index === 2
          ? { tool_calls: [{ index: 0, id: "date", type: "function", function: { name: "getCurrentDate", arguments: "{}" } }] }
          : { content: "The date is 2026-10-02." };
      const chunks = [
        { id: "step", choices: [{ index: 0, delta, finish_reason: null }] },
        { id: "step", choices: [{ index: 0, delta: {}, finish_reason: index < 3 ? "tool_calls" : "stop" }] },
      ];
      return new Response(chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n", {
        headers: { "Content-Type": "text/event-stream" },
      });
    },
  });
  const deferred = createDeferredTools(authorized);
  const result = streamText({
    model: provider.chatModel("test"), prompt: "Get today's date using the tool.",
    tools: deferred.tools, stopWhen: stepCountIs(4), maxRetries: 0,
    prepareStep: () => ({ activeTools: deferred.activeTools() }),
  });
  assert.equal(await result.text, "The date is 2026-10-02.");
  assert.equal(executions, 1);
  assert.equal(requests.length, 3);
  // Essentials are preloaded, so the first step can already act; unrelated schemas still never leak.
  assert.deepEqual(requests[0].tools.map(entry => entry.function.name).sort(), ["findAvailableTools", "getCurrentDate"]);
  assert.ok(JSON.stringify(requests[0]).length < 5000, "unrelated schemas must not leak into the first step");
  for (const request of requests.slice(1)) {
    assert.deepEqual(request.tools.map(entry => entry.function.name).sort(), ["findAvailableTools", "getCurrentDate"]);
    assert.ok(JSON.stringify(request).length < 5000, "unrelated schemas must not leak into any step");
  }
  assert.equal(deferred.tools.getCurrentDate, authorized.getCurrentDate, "retain the existing tenant/approval-aware executor");
});

test("discovery cannot expose unauthorized tools and state is isolated between requests", async () => {
  let actions = 0;
  const authorized = { readFile: tool({ description: "Read a file", inputSchema: z.object({}), execute: async () => { actions++; } }) };
  const first = createDeferredTools(authorized);
  const second = createDeferredTools(authorized);
  const options = { toolCallId: "test", messages: [] };
  const output = await first.tools.findAvailableTools.execute!({ toolNames: ["readFile", "deleteAll", "__proto__"] }, options);
  assert.ok("tools" in output);
  assert.deepEqual(output.tools.map(entry => entry.name), ["readFile"]);
  assert.deepEqual(output.unavailableToolNames, ["deleteAll", "__proto__"]);
  assert.deepEqual(first.activeTools(), ["findAvailableTools", "readFile"]);
  assert.deepEqual(second.activeTools(), ["findAvailableTools"]);
  assert.equal(actions, 0, "discovery must not execute work");
  await first.tools.findAvailableTools.execute!({ toolNames: ["unavailable"] }, options);
  assert.deepEqual(first.activeTools(), ["findAvailableTools"]);
});

test("task lookup loads a bounded set of matching authorized tools", async () => {
  const authorized = {
    getCurrentDate: tool({ description: "Get the current date and day of week", inputSchema: z.object({}) }),
    getRevenue: tool({ description: "Get business revenue", inputSchema: z.object({}) }),
  };
  const deferred = createDeferredTools(authorized);
  const output = await deferred.tools.findAvailableTools.execute!({ query: "current date" }, { toolCallId: "test", messages: [] });
  assert.ok("tools" in output);
  assert.deepEqual(output.tools.map(entry => entry.name), ["getCurrentDate"]);
  assert.ok(deferred.activeTools().length <= 4);
});

test("deferral switches on once the registry is too large to send every schema", () => {
  assert.equal(shouldDeferTools(40), false);
  assert.equal(shouldDeferTools(41), true);
});

test("the tools a request needs are loaded before the first step, with no discovery detour", () => {
  const authorized: ToolSet = {
    getRevenue: tool({ description: "Get revenue and sales totals", inputSchema: z.object({}), execute: async () => ({}) }),
    searchWeb: tool({ description: "Search the web", inputSchema: z.object({ q: z.string() }), execute: async () => ({}) }),
    deleteEverything: tool({ description: "Remove records", inputSchema: z.object({}), execute: async () => ({}) }),
  };
  const deferred = createDeferredTools(authorized, "show me my revenue totals");
  const active = deferred.activeTools();
  assert.ok(active.includes("getRevenue"), "the matching tool is active at step one");
  assert.ok(active.includes("searchWeb"), "essentials are always active");
  assert.ok(!active.includes("deleteEverything"), "unrelated tools stay out");
});

test("lookAtScreen is active from the first step even when the request never mentions it", () => {
  const authorized: ToolSet = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [
    `unrelated${index}`, tool({ description: "Unrelated tool about invoices", inputSchema: z.object({}) }),
  ]));
  authorized.lookAtScreen = tool({ description: "Look at the user's screen", inputSchema: z.object({}) });
  const active = createDeferredTools(authorized, "and not your model, the one I use in Claude").activeTools();
  assert.ok(active.includes("lookAtScreen"));
});

test("a map request loads generateMap and geocode even when many tools outrank them", () => {
  const authorized: ToolSet = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [
    `companyLocations${index}`, tool({ description: "Company office locations records", inputSchema: z.object({}) }),
  ]));
  authorized.searchWeb = tool({ description: "Search the web", inputSchema: z.object({}) });
  authorized.generateMap = tool({ description: "Generate a chat-ready map visualization", inputSchema: z.object({}) });
  authorized.geocode = tool({ description: "Look up coordinates", inputSchema: z.object({}) });
  const active = createDeferredTools(authorized, "Show me JP Morgan company locations on a map").activeTools();
  assert.ok(active.includes("generateMap"));
  assert.ok(active.includes("geocode"));
  const plain = createDeferredTools(authorized, "hello there").activeTools();
  assert.ok(!plain.includes("generateMap"));
});

test("a deck request loads generatePresentation ahead of generateDocument, even when many tools outrank it", () => {
  const authorized: ToolSet = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [
    `documentRecords${index}`, tool({ description: "Document and presentation records", inputSchema: z.object({}) }),
  ]));
  authorized.generateDocument = tool({ description: "Create downloadable documents", inputSchema: z.object({}) });
  authorized.generatePresentation = tool({ description: "Create a slide deck", inputSchema: z.object({}) });
  authorized.revisePresentation = tool({ description: "Change a slide deck", inputSchema: z.object({}) });
  const active = createDeferredTools(authorized, "Make me a pitch deck about our Q3 results").activeTools();
  assert.ok(active.includes("generatePresentation"));
  assert.ok(active.includes("revisePresentation"));
  const revise = createDeferredTools(authorized, "shorten the slides in that presentation").activeTools();
  assert.ok(revise.includes("revisePresentation"));
  const plain = createDeferredTools(authorized, "hello there").activeTools();
  assert.ok(!plain.includes("generatePresentation"));
});

test("after an outline, a bare 'build it' still loads the presentation tools and says what to call", () => {
  const authorized: ToolSet = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`records${index}`, tool({ description: "Records", inputSchema: z.object({}) })]));
  authorized.generatePresentation = tool({ description: "Create a slide deck", inputSchema: z.object({}) });
  authorized.revisePresentation = tool({ description: "Change a slide deck", inputSchema: z.object({}) });
  const withContext = createDeferredTools(authorized, "build it", { presentationInProgress: true });
  assert.ok(withContext.activeTools().includes("generatePresentation"));
  assert.match(withContext.systemAddition, /generatePresentation with stage 'deck'/);
});
