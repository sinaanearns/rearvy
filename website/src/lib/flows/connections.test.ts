import assert from "node:assert/strict";
import test from "node:test";

import { authHeaders, cleanConnectorName, cleanEndpoint, connectorToolPrefix, detectProvider, explainConnectFailure } from "./connections";
import { FlowError } from "./types";

test("cleanEndpoint accepts public https MCP URLs only", () => {
  assert.equal(cleanEndpoint("https://mcp.zapier.com/api/mcp/s/abc/mcp").host, "mcp.zapier.com");
  assert.throws(() => cleanEndpoint("http://mcp.zapier.com/x"), FlowError);
  assert.throws(() => cleanEndpoint("https://user:pw@example.com/mcp"), FlowError);
  assert.throws(() => cleanEndpoint("https://127.0.0.1/mcp"), FlowError);
  assert.throws(() => cleanEndpoint("https://192.168.1.4/mcp"), FlowError);
  assert.throws(() => cleanEndpoint("not a url"), FlowError);
});

test("authHeaders uses x-api-key for Composio and bearer tokens elsewhere", () => {
  assert.deepEqual(authHeaders("composio", " ak_123 "), { "x-api-key": "ak_123" });
  assert.deepEqual(authHeaders("n8n", "tok"), { Authorization: "Bearer tok" });
  assert.deepEqual(authHeaders("zapier", ""), {});
  assert.throws(() => authHeaders("custom", "a\r\nInjected: 1"), FlowError);
});

test("Composio's hosted MCP gets its consumer key header", () => {
  assert.deepEqual(authHeaders("composio", "ck_abc"), { "x-consumer-api-key": "ck_abc" });
  assert.deepEqual(authHeaders("composio", "abc", new URL("https://connect.composio.dev/mcp")), { "x-consumer-api-key": "abc" });
  assert.deepEqual(authHeaders("composio", "ak_1", new URL("https://connect.composio.dev/mcp")), { "x-api-key": "ak_1" });
});

test("explainConnectFailure turns a 401 into what to paste", () => {
  assert.match(explainConnectFailure("composio", "Your Composio", "SSE error: Non-200 status code (401)", false), /consumer key \(starts with ck_\)/);
  assert.match(explainConnectFailure("zapier", "Zapier", "Unauthorized", true), /rejected that token/);
  assert.match(explainConnectFailure("n8n", "n8n", "timeout", false), /Could not connect to n8n: timeout/);
});

test("detectProvider recognises Composio, Zapier and n8n URLs", () => {
  assert.equal(detectProvider(new URL("https://connect.composio.dev/mcp")), "composio");
  assert.equal(detectProvider(new URL("https://mcp.zapier.com/api/mcp/s/abc/mcp")), "zapier");
  assert.equal(detectProvider(new URL("https://acme.app.n8n.cloud/mcp/abc")), "n8n");
  assert.equal(detectProvider(new URL("https://tools.example.com/mcp")), "custom");
});

test("connector names default per platform and get their own tool namespace", () => {
  assert.equal(cleanConnectorName("  ", "composio"), "Composio");
  assert.equal(cleanConnectorName(" my  zaps ", "zapier"), "my zaps");
  assert.throws(() => cleanConnectorName("x".repeat(41), "custom"), FlowError);
  assert.equal(connectorToolPrefix("composio"), "conn_composio");
  assert.equal(connectorToolPrefix("My Gmail!"), "conn_my_gmail");
});
