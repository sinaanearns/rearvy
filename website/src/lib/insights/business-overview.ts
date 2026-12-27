import {
  SCAN_WINDOW_DAYS,
  scanBusinessRisks,
  type RiskOrder,
  type RiskProduct,
  type RiskReview,
  type RiskScan,
} from "../business-risk/analysis";

/**
 * The Business tab: how the business is doing, from the store data Rearvy has
 * synced. Every figure is computed from real orders; nothing is estimated. When
 * there is nothing to compute, the result says so instead of showing zeros that
 * look like a bad month.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export type TopProduct = { title: string; revenue: number };

export type BusinessOverview = {
  hasData: boolean;
  windowDays: number;
  revenue: number;
  previousRevenue: number;
  /** Null when the previous period had no revenue to compare against. */
  revenueChangePct: number | null;
  orders: number;
  previousOrders: number;
  ordersChangePct: number | null;
  averageOrderValue: number | null;
  /** Share of identified customers who ordered more than once in the window; null when too few are identified. */
  repeatCustomerRate: number | null;
  topProducts: TopProduct[];
  scan: RiskScan;
};

function change(previous: number, current: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

export function summarizeBusiness(input: {
  orders: RiskOrder[];
  products: RiskProduct[];
  reviews: RiskReview[];
  now?: Date;
}): BusinessOverview {
  const now = input.now ?? new Date();
  const end = now.getTime();
  const currentStart = end - SCAN_WINDOW_DAYS * DAY_MS;
  const previousStart = currentStart - SCAN_WINDOW_DAYS * DAY_MS;

  const timed = input.orders
    .map((order) => ({ order, time: Date.parse(order.placedAt) }))
    .filter(({ time }) => Number.isFinite(time) && time >= previousStart && time <= end);
  const current = timed.filter(({ time }) => time >= currentStart).map(({ order }) => order);
  const previous = timed.filter(({ time }) => time < currentStart).map(({ order }) => order);

  const revenue = current.reduce((total, order) => total + order.total, 0);
  const previousRevenue = previous.reduce((total, order) => total + order.total, 0);

  const byProduct = new Map<string, number>();
  for (const order of current) {
    for (const item of order.items) byProduct.set(item.title, (byProduct.get(item.title) ?? 0) + item.revenue);
  }

  const ordersByCustomer = new Map<string, number>();
  for (const order of current) {
    if (order.customerKey) ordersByCustomer.set(order.customerKey, (ordersByCustomer.get(order.customerKey) ?? 0) + 1);
  }
  const repeatCustomerRate =
    ordersByCustomer.size >= 10
      ? Math.round(([...ordersByCustomer.values()].filter((count) => count > 1).length / ordersByCustomer.size) * 1000) / 10
      : null;

  return {
    hasData: timed.length > 0,
    windowDays: SCAN_WINDOW_DAYS,
    revenue: round2(revenue),
    previousRevenue: round2(previousRevenue),
    revenueChangePct: change(previousRevenue, revenue),
    orders: current.length,
    previousOrders: previous.length,
    ordersChangePct: change(previous.length, current.length),
    averageOrderValue: current.length > 0 ? round2(revenue / current.length) : null,
    repeatCustomerRate,
    topProducts: [...byProduct.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([title, value]) => ({ title, revenue: round2(value) })),
    scan: scanBusinessRisks({ ...input, now }),
  };
}
