import assert from "node:assert/strict";
import test from "node:test";
import { buildComposioToolSet, composioToolName, composioToolNeedsApproval, composioWritesEnabled, writeSessionConfig, getComposioTools, isComposioConfigured, readOnlySessionConfig } from "./composio.ts";

test("composio stays off without an API key and never throws", async context => {
  const previous = process.env.COMPOSIO_API_KEY;
  delete process.env.COMPOSIO_API_KEY;
  context.after(() => { if (previous !== undefined) process.env.COMPOSIO_API_KEY = previous; });
  assert.equal(isComposioConfigured(), false);
  assert.deepEqual(await getComposioTools("user-1"), {});
});

test("the session is read-only with proxy execution off", () => {
  const config = readOnlySessionConfig();
  assert.deepEqual(config.tags, ["readOnlyHint"]);
  assert.equal(config.sandbox.enableProxyExecution, false);
  assert.equal(config.sandbox.enable, false);
  assert.equal(config.mcp, true);
});

test("tool names are prefixed so the router classifies them as MCP", () => {
  assert.equal(composioToolName("COMPOSIO_SEARCH_TOOLS"), "mcp_composio_composio_search_tools");
  assert.equal(composioToolName("a b/c"), "mcp_composio_a_b_c");
});

test("meta tools forward arguments and surface MCP errors as results", async () => {
  const calls: unknown[] = [];
  const client = {
    callTool: async (request: { name: string; arguments: Record<string, unknown> }) => {
      calls.push(request);
      if (request.name === "BAD") return { isError: true, content: [{ type: "text", text: "no access" }] };
      if (request.name === "THROWS") throw new Error("socket closed");
      return { content: [{ type: "text", text: "ok" }] };
    },
  };
  const tools = buildComposioToolSet(client, [
    { name: "COMPOSIO_SEARCH_TOOLS", description: "find", inputSchema: { type: "object", properties: { q: { type: "string" } } } },
    { name: "BAD" },
    { name: "THROWS" },
  ]);
  assert.equal(Object.keys(tools).length, 3);
  const opts = { toolCallId: "t", messages: [] };
  const ok = await tools[composioToolName("COMPOSIO_SEARCH_TOOLS")].execute!({ q: "gmail" }, opts);
  assert.deepEqual(calls[0], { name: "COMPOSIO_SEARCH_TOOLS", arguments: { q: "gmail" } });
  assert.deepEqual(ok, { content: [{ type: "text", text: "ok" }] });
  const bad = (await tools[composioToolName("BAD")].execute!({}, opts)) as { isError: boolean; content: { text: string }[] };
  assert.equal(bad.isError, true);
  assert.equal(bad.content[0].text, "no access");
  const thrown = (await tools[composioToolName("THROWS")].execute!({}, opts)) as { content: { text: string }[] };
  assert.match(thrown.content[0].text, /socket closed/);
});

test("writes stay off unless explicitly enabled, and proxy execution is never on", context => {
  const previous = process.env.COMPOSIO_ENABLE_WRITES;
  context.after(() => { if (previous === undefined) delete process.env.COMPOSIO_ENABLE_WRITES; else process.env.COMPOSIO_ENABLE_WRITES = previous; });
  delete process.env.COMPOSIO_ENABLE_WRITES;
  assert.equal(composioWritesEnabled(), false);
  process.env.COMPOSIO_ENABLE_WRITES = "true";
  assert.equal(composioWritesEnabled(), true);
  const config = writeSessionConfig();
  assert.equal(config.sandbox.enableProxyExecution, false);
  assert.equal(config.sandbox.enable, false);
  assert.equal("tags" in config, false);
});

test("with writes on, execution tools pause for approval and lookups do not", () => {
  const client = { callTool: async () => ({ content: [] }) };
  const names = ["COMPOSIO_SEARCH_TOOLS", "COMPOSIO_MULTI_EXECUTE_TOOL", "COMPOSIO_MANAGE_CONNECTIONS"];
  const writable = buildComposioToolSet(client, names.map(name => ({ name })), { writesEnabled: true }) as Record<string, { needsApproval?: unknown }>;
  assert.equal(writable[composioToolName("COMPOSIO_SEARCH_TOOLS")].needsApproval, undefined);
  assert.equal(writable[composioToolName("COMPOSIO_MANAGE_CONNECTIONS")].needsApproval, undefined);
  assert.equal(writable[composioToolName("COMPOSIO_MULTI_EXECUTE_TOOL")].needsApproval, true);
  const readOnly = buildComposioToolSet(client, names.map(name => ({ name }))) as Record<string, { needsApproval?: unknown }>;
  assert.equal(readOnly[composioToolName("COMPOSIO_MULTI_EXECUTE_TOOL")].needsApproval, undefined);
  assert.equal(composioToolNeedsApproval("COMPOSIO_MULTI_EXECUTE_TOOL", false), false);
});
