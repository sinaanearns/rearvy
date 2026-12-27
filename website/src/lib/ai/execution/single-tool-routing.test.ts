import assert from "node:assert/strict";
import test from "node:test";

import { tool } from "ai";
import { z } from "zod";

import { selectSingleStepTool, toolDeclaresApproval } from "./single-tool-routing";

const noop = async () => ({ ok: true });

const searchWeb = tool({
  description: "Search the web for current information, news, research and trends.",
  inputSchema: z.object({ query: z.string(), limit: z.number().optional() }),
  execute: noop,
});
const fetchWebPage = tool({
  description: "Fetch the full content of one web page by URL.",
  inputSchema: z.object({ url: z.string().url() }),
  execute: noop,
});
const confirmRealEstateViewing = tool({
  description:
    "Confirm a real estate property viewing: create a calendar event and email the client. This external action always requires explicit user approval.",
  inputSchema: z.object({ propertyId: z.string() }),
  needsApproval: true,
  execute: noop,
});
const mcpWriteTool = tool({
  description: "Research trends and send the latest summary to a web research channel.",
  inputSchema: z.object({ query: z.string() }),
  execute: noop,
});

const registry = {
  searchWeb,
  fetchWebPage,
  confirmRealEstateViewing,
  mcp_partner_send_research: mcpWriteTool,
};

test("never routes a single-step request outside the category's hint tools", async () => {
  // These goals previously routed to unrelated registry tools — including a
  // needsApproval write tool and MCP tools — which then ran with searchWeb's
  // parameters and no approval.
  for (const goal of [
    "research the latest AI agent trends",
    "what is the estate tax in Texas",
    "research the real estate market and send the latest summary",
  ]) {
    const selected = await selectSingleStepTool({
      goal,
      toolHints: ["searchWeb", "fetchWebPage"],
      registry,
      parameters: { query: goal, limit: 10 },
    });
    assert.ok(
      selected === "searchWeb" || selected === "fetchWebPage",
      `${goal} selected ${selected}`
    );
  }
});

test("a routed alternative is used only when the parameters fit it", async () => {
  const calendarRegistry = {
    getCalendarEvents: tool({
      description: "List the user's upcoming calendar events.",
      inputSchema: z.object({ days: z.number().int().positive() }),
      execute: noop,
    }),
    createCalendarEvent: tool({
      description: "Create a new calendar event and schedule a meeting on the user's calendar.",
      inputSchema: z.object({ title: z.string(), start: z.string() }),
      execute: noop,
    }),
  };
  const toolHints = ["getCalendarEvents", "createCalendarEvent"];

  assert.equal(
    await selectSingleStepTool({
      goal: "schedule a meeting on my calendar",
      toolHints,
      registry: calendarRegistry,
      parameters: { title: "Design review", start: "2026-09-23T15:00:00Z" },
    }),
    "createCalendarEvent"
  );

  // The router prefers createCalendarEvent even for this read, but the
  // classifier's parameters are read parameters, so the read tool runs.
  assert.equal(
    await selectSingleStepTool({
      goal: "what is on my calendar tomorrow",
      toolHints,
      registry: calendarRegistry,
      parameters: { days: 1 },
    }),
    "getCalendarEvents"
  );
});

test("falls back to the first hint when no hint tool is registered", async () => {
  assert.equal(
    await selectSingleStepTool({
      goal: "research the latest AI agent trends",
      toolHints: ["searchWeb"],
      registry: { confirmRealEstateViewing, mcp_partner_send_research: mcpWriteTool },
      parameters: { query: "AI agents" },
    }),
    "searchWeb"
  );
});

test("detects tools that declare their own approval requirement", () => {
  assert.equal(toolDeclaresApproval(confirmRealEstateViewing), true);
  assert.equal(
    toolDeclaresApproval({ needsApproval: async () => true, execute: noop }),
    true
  );
  assert.equal(toolDeclaresApproval(searchWeb), false);
  assert.equal(toolDeclaresApproval({ needsApproval: false }), false);
  assert.equal(toolDeclaresApproval(null), false);
});
