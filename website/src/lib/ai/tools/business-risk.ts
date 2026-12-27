import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "../types";
import { COLLECTIONS } from "@/lib/firebase/schema";
import {
  computeRunway,
  SCAN_WINDOW_DAYS,
  scanBusinessRisks,
  type RiskOrder,
} from "@/lib/business-risk/analysis";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ORDERS = 5_000;
const MAX_REVIEWS = 500;

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function toRiskOrder(data: Record<string, unknown>): RiskOrder {
  const lineItems = Array.isArray(data.line_items) ? data.line_items : [];
  return {
    placedAt: text(data.placed_at),
    total: toNumber(data.total_price),
    customerKey: text(data.customer_email).toLowerCase() || text(data.customer_name) || null,
    items: lineItems.flatMap((item) => {
      if (typeof item !== "object" || item === null) return [];
      const row = item as Record<string, unknown>;
      const title = text(row.title);
      return title ? [{ title, revenue: toNumber(row.price) * (toNumber(row.quantity) || 1) }] : [];
    }),
  };
}

async function loadRecentOrders(ctx: ToolContext, days: number) {
  const since = new Date(Date.now() - days * DAY_MS).toISOString();
  const snapshot = await ctx.adminDb
    .collection(COLLECTIONS.ORDERS)
    .where("user_id", "==", ctx.userId)
    .where("placed_at", ">=", since)
    .limit(MAX_ORDERS)
    .get();
  const rows = snapshot.docs.map((doc) => doc.data() as Record<string, unknown>);
  return {
    rows,
    truncated: snapshot.size >= MAX_ORDERS,
    orders: rows.map(toRiskOrder),
  };
}

function mostCommonCurrency(rows: Array<Record<string, unknown>>): string | null {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const code = text(row.currency).toUpperCase();
    if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  let winner: string | null = null;
  let highest = 0;
  for (const [code, count] of counts) {
    if (count > highest) {
      winner = code;
      highest = count;
    }
  }
  return winner;
}

export function scanBusinessRisksTool(ctx: ToolContext) {
  return tool({
    description:
      "Scan the owner's connected store data for early warning signs: falling revenue, dependence on a few customers or one product, low repeat purchase, best-sellers out of stock, weak ratings. Compares the last 30 days with the 30 before. Read-only. Reports only what the synced data supports and lists what it could not assess (cash, costs, competition, legal, team), so never present those as checked. Use when the owner asks how the business is doing, what could go wrong, or before planning a big change.",
    inputSchema: z.object({}).strict(),
    execute: async () => {
      try {
        const windowDays = SCAN_WINDOW_DAYS * 2;
        const [orderData, productSnapshot, reviewSnapshot] = await Promise.all([
          loadRecentOrders(ctx, windowDays),
          ctx.adminDb
            .collection(COLLECTIONS.PRODUCTS)
            .where("user_id", "==", ctx.userId)
            .where("status", "==", "active")
            .get(),
          ctx.adminDb
            .collection(COLLECTIONS.PRODUCT_REVIEWS)
            .where("user_id", "==", ctx.userId)
            .limit(MAX_REVIEWS)
            .get(),
        ]);

        const scan = scanBusinessRisks({
          orders: orderData.orders,
          products: productSnapshot.docs.flatMap((doc) => {
            const data = doc.data() as Record<string, unknown>;
            const title = text(data.title);
            // A product with no tracked inventory has nothing to say about stock.
            return title && data.inventory_quantity !== undefined && data.inventory_quantity !== null
              ? [{ title, inventory: toNumber(data.inventory_quantity) }]
              : [];
          }),
          reviews: reviewSnapshot.docs.map((doc) => ({
            rating: toNumber((doc.data() as Record<string, unknown>).rating),
          })),
        });

        return {
          ok: true,
          ...scan,
          currency: mostCommonCurrency(orderData.rows),
          note:
            scan.confidence === "none"
              ? "No orders were found in the last 60 days, so nothing could be scored. Check that the store is connected and synced."
              : orderData.truncated
                ? `Only the most recent ${MAX_ORDERS} orders were read, so figures may undercount.`
                : undefined,
        };
      } catch {
        return {
          ok: false,
          errorCode: "RISK_SCAN_FAILED",
          message: "The business risk scan could not read the store data.",
          action: "Try again after the next sync.",
        };
      }
    },
  });
}

export function calculateRunwayTool(ctx: ToolContext) {
  return tool({
    description:
      "Work out how many months of cash the business has. Needs cash on hand and monthly expenses from the owner; ask them, never assume. Monthly cash in defaults to the last 30 days of synced order revenue, which is revenue not profit, so say so and prefer the owner's own figure when they have one. Returns net monthly burn, months of runway, the date cash runs out, how much monthly spending to cut to reach twelve months, and what-if cases. Read-only.",
    inputSchema: z
      .object({
        cashOnHand: z.number().min(0).describe("Cash available now, in the business currency."),
        monthlyExpenses: z.number().min(0).describe("Total money going out each month."),
        monthlyCashIn: z
          .number()
          .min(0)
          .optional()
          .describe("Money coming in each month. Omit to use the last 30 days of synced order revenue."),
      })
      .strict(),
    execute: async ({ cashOnHand, monthlyExpenses, monthlyCashIn }) => {
      let cashIn = monthlyCashIn;
      let cashInSource: "owner" | "synced_order_revenue" = "owner";
      let currency: string | null = null;
      try {
        if (cashIn === undefined) {
          const { rows, orders } = await loadRecentOrders(ctx, SCAN_WINDOW_DAYS);
          cashIn = orders.reduce((total, order) => total + order.total, 0);
          cashInSource = "synced_order_revenue";
          currency = mostCommonCurrency(rows);
        }
      } catch {
        return {
          ok: false,
          errorCode: "RUNWAY_REVENUE_UNAVAILABLE",
          message: "Synced revenue could not be read.",
          action: "Ask the owner for monthly cash in and call this again with it.",
        };
      }

      const runway = computeRunway({ cashOnHand, monthlyExpenses, monthlyCashIn: cashIn ?? 0 });
      return {
        ok: true,
        ...runway,
        inputs: { cashOnHand, monthlyExpenses, monthlyCashIn: cashIn ?? 0, cashInSource, currency },
        note:
          cashInSource === "synced_order_revenue"
            ? "Cash in is the last 30 days of order revenue, not profit or settled payouts. Refunds, fees and timing are not subtracted."
            : undefined,
      };
    },
  });
}
