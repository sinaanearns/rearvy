import assert from "node:assert/strict";
import test from "node:test";
import type { ToolContext } from "../types";
import { calculateRunwayTool, scanBusinessRisksTool } from "./business-risk.ts";

type Row = Record<string, unknown>;

function contextWith(collections: Record<string, Row[]>, seen: string[] = []): ToolContext {
  const query = (name: string) => {
    const chain = {
      where: (field: string, op: string, value: unknown) => {
        seen.push(`${name}:${field}${op}${String(value).slice(0, 4)}`);
        return chain;
      },
      limit: () => chain,
      get: async () => {
        const docs = (collections[name] ?? []).map((data, index) => ({ id: String(index), data: () => data }));
        return { docs, size: docs.length };
      },
    };
    return chain;
  };
  return { userId: "owner-1", adminDb: { collection: query } as unknown as ToolContext["adminDb"] };
}

const run = (tool: { execute?: (input: never, options: never) => unknown }, input: object = {}) =>
  tool.execute!(input as never, { toolCallId: "t", messages: [] } as never) as Promise<Record<string, unknown>>;

test("the risk scan only reads the signed-in owner's rows and maps Shopify fields", async () => {
  const seen: string[] = [];
  const day = 24 * 60 * 60 * 1000;
  const orders: Row[] = Array.from({ length: 6 }, (_, index) => ({
    placed_at: new Date(Date.now() - (40 + index) * day).toISOString(),
    total_price: "100",
    customer_email: `Buyer${index}@Example.com`,
    currency: "gbp",
    line_items: [{ title: "Hero", price: "100", quantity: 1 }],
  }));
  const recent: Row[] = [
    {
      placed_at: new Date(Date.now() - day).toISOString(),
      total_price: "20",
      customer_email: "buyer0@example.com",
      currency: "gbp",
      line_items: [{ title: "Hero", price: "20", quantity: 1 }],
    },
  ];
  const result = await run(scanBusinessRisksTool(contextWith({ orders: [...orders, ...recent] }, seen)));
  assert.equal(result.ok, true);
  assert.equal(result.currency, "GBP");
  assert.equal((result.figures as { previousOrders: number }).previousOrders, 6);
  assert.equal((result.signals as Array<{ id: string }>)[0].id, "revenue_decline");
  assert.ok(seen.every((entry) => entry.includes("user_id==owne") || !entry.includes("user_id")));
  assert.ok(seen.filter((entry) => entry.includes("user_id")).length >= 3);
});

test("the risk scan says plainly when there is nothing to score", async () => {
  const result = await run(scanBusinessRisksTool(contextWith({})));
  assert.equal(result.ok, true);
  assert.equal(result.overall, "insufficient_data");
  assert.match(String(result.note), /No orders/);
});

test("runway uses the owner's own cash-in figure without touching the database", async () => {
  const seen: string[] = [];
  const result = await run(
    calculateRunwayTool(contextWith({}, seen)),
    { cashOnHand: 60_000, monthlyExpenses: 30_000, monthlyCashIn: 20_000 }
  );
  assert.equal(result.ok, true);
  assert.equal(result.runwayMonths, 6);
  assert.deepEqual(seen, []);
  assert.equal((result.inputs as { cashInSource: string }).cashInSource, "owner");
  assert.equal(result.note, undefined);
});

test("runway falls back to synced revenue and says it is revenue, not profit", async () => {
  const result = await run(
    calculateRunwayTool(
      contextWith({
        orders: [{ placed_at: new Date().toISOString(), total_price: 4_000, currency: "usd", line_items: [] }],
      })
    ),
    { cashOnHand: 12_000, monthlyExpenses: 10_000 }
  );
  assert.equal((result.inputs as { monthlyCashIn: number }).monthlyCashIn, 4_000);
  assert.equal((result.inputs as { cashInSource: string }).cashInSource, "synced_order_revenue");
  assert.equal(result.runwayMonths, 2);
  assert.match(String(result.note), /not profit/);
});
