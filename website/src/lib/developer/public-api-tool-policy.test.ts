import assert from "node:assert/strict";
import test from "node:test";

import {
  filterPublicApiToolNames,
  getPublicApiToolAccess,
  getPublicApiToolWorkBudgetMicrousd,
  includesPaidPublicApiTool,
} from "./public-api-tool-policy.ts";

test("a direct tool call holds exactly its worst case", () => {
  // One search at $8 per 1,000.
  assert.equal(getPublicApiToolWorkBudgetMicrousd("searchWeb"), 8_000);
  // Reads of the caller's own data hold nothing.
  assert.equal(getPublicApiToolWorkBudgetMicrousd("getRevenue"), 0);
  // A long memory query is covered at one token per byte.
  assert.ok(
    getPublicApiToolWorkBudgetMicrousd("searchMemories", { query: "x".repeat(20_000) }) >= 20_000
  );
});

test("the best-trade ceiling follows the candidates the call asks for", () => {
  const perCandidate = 9 * 8_000;
  // Default: 6 symbols x 2 timeframes.
  assert.equal(
    getPublicApiToolWorkBudgetMicrousd("getBestTradeOpportunity"),
    12 * perCandidate + 10_000
  );
  const twenty = Array.from({ length: 20 }, (_, index) => ({
    symbol: `SYM${index}`,
    timeframe: "H1",
  }));
  assert.equal(
    getPublicApiToolWorkBudgetMicrousd("getBestTradeOpportunity", { candidates: twenty }),
    20 * perCandidate + 10_000
  );
  // The arguments are not validated yet, so an oversized list is capped at
  // the schema's limit of 20 rather than holding thousands of dollars.
  const oversized = Array.from({ length: 30_000 }, () => 0);
  assert.equal(
    getPublicApiToolWorkBudgetMicrousd("getBestTradeOpportunity", { candidates: oversized }),
    20 * perCandidate + 10_000
  );
  assert.equal(
    getPublicApiToolWorkBudgetMicrousd("getBestTradeOpportunity", {
      symbols: ["BTC/USD"],
      timeframe: "H4",
    }),
    perCandidate + 10_000
  );
});

test("chat sets tool credit aside only when a paid tool is allowed", () => {
  assert.equal(includesPaidPublicApiTool(["getRevenue", "getOrders"]), false);
  assert.equal(includesPaidPublicApiTool(["getRevenue", "searchWeb"]), true);
  assert.equal(includesPaidPublicApiTool(["generateDocument"]), true);
  assert.equal(includesPaidPublicApiTool([]), false);
});

test("direct API tool execution is limited to classified read-only tools", () => {
  assert.deepEqual(getPublicApiToolAccess("searchWeb", "direct"), {
    allowed: true,
    risk: "read",
  });
  assert.equal(getPublicApiToolAccess("generateDocument", "direct").allowed, false);
  assert.equal(getPublicApiToolAccess("saveMemory", "direct").allowed, false);
  assert.equal(getPublicApiToolAccess("runTerminalCommand", "direct").allowed, false);
});

test("chat may use read and draft tools but never write or admin tools", () => {
  assert.equal(getPublicApiToolAccess("generateDocument", "chat").allowed, true);
  assert.equal(getPublicApiToolAccess("searchMemories", "chat").allowed, true);
  assert.equal(getPublicApiToolAccess("createCalendarEvent", "chat").allowed, false);
  assert.equal(getPublicApiToolAccess("runTerminalCommand", "chat").allowed, false);
});

test("requested tool names are deduplicated and intersected with the public policy", () => {
  assert.deepEqual(
    filterPublicApiToolNames(
      ["searchWeb", "searchWeb", "saveMemory", "getCurrentDate"],
      "chat"
    ),
    ["searchWeb", "getCurrentDate"]
  );
});
