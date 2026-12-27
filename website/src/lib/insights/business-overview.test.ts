import assert from "node:assert/strict";
import test from "node:test";

import type { RiskOrder } from "../business-risk/analysis";
import { summarizeBusiness } from "./business-overview";

const NOW = new Date("2026-10-13T12:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

function order(days: number, total: number, customer: string | null, title = "Widget"): RiskOrder {
  return { placedAt: daysAgo(days), total, customerKey: customer, items: [{ title, revenue: total }] };
}

test("with no orders it says there is no data instead of showing a bad month", () => {
  const result = summarizeBusiness({ orders: [], products: [], reviews: [], now: NOW });
  assert.equal(result.hasData, false);
  assert.equal(result.averageOrderValue, null);
  assert.equal(result.revenueChangePct, null);
  assert.deepEqual(result.topProducts, []);
});

test("figures compare the last 30 days with the 30 before, from real orders only", () => {
  const orders = [
    order(5, 100, "a"), order(10, 300, "b"), order(20, 100, "a", "Gadget"),
    order(40, 250, "c"), order(50, 250, "d"),
    order(90, 9_999, "z"), // outside both windows
  ];
  const result = summarizeBusiness({ orders, products: [], reviews: [], now: NOW });
  assert.equal(result.hasData, true);
  assert.equal(result.revenue, 500);
  assert.equal(result.previousRevenue, 500);
  assert.equal(result.revenueChangePct, 0);
  assert.equal(result.orders, 3);
  assert.equal(result.previousOrders, 2);
  assert.equal(result.ordersChangePct, 50);
  assert.equal(result.averageOrderValue, 166.67);
  assert.deepEqual(result.topProducts, [{ title: "Widget", revenue: 400 }, { title: "Gadget", revenue: 100 }]);
});

test("a rising or falling month is a percentage, and no previous revenue means no percentage", () => {
  const up = summarizeBusiness({ orders: [order(5, 150, "a"), order(40, 100, "b")], products: [], reviews: [], now: NOW });
  assert.equal(up.revenueChangePct, 50);
  const first = summarizeBusiness({ orders: [order(5, 150, "a")], products: [], reviews: [], now: NOW });
  assert.equal(first.revenueChangePct, null);
});

test("repeat customer rate needs at least ten identified customers", () => {
  const few = summarizeBusiness({ orders: [order(1, 10, "a"), order(2, 10, "a")], products: [], reviews: [], now: NOW });
  assert.equal(few.repeatCustomerRate, null);

  const orders: RiskOrder[] = [];
  for (let index = 0; index < 10; index += 1) orders.push(order(index + 1, 10, `c${index}`));
  orders.push(order(11, 10, "c0"), order(12, 10, "c1"));
  const many = summarizeBusiness({ orders, products: [], reviews: [], now: NOW });
  assert.equal(many.repeatCustomerRate, 20);
});
