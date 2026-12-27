/**
 * Business risk analysis for the assistant and for slave missions.
 *
 * Everything here is a pure function of data Rearvy already holds (orders,
 * products, reviews) or of numbers the owner has stated. It never invents a
 * figure: a risk that needs data we do not have is reported under `notAssessed`
 * with what is missing, not guessed.
 */

export type RiskSeverity = "low" | "medium" | "high";
export type RiskCategory = "demand" | "customers" | "product" | "operations" | "reputation";
export type ScanConfidence = "none" | "low" | "medium" | "high";

export type RiskOrder = {
  placedAt: string;
  total: number;
  /** Stable customer identity, or null when the order carries none. */
  customerKey: string | null;
  items: Array<{ title: string; revenue: number }>;
};

export type RiskProduct = {
  title: string;
  inventory: number;
};

export type RiskReview = {
  rating: number;
};

export type RiskSignal = {
  id: string;
  category: RiskCategory;
  severity: RiskSeverity;
  title: string;
  evidence: string;
  suggestedAction: string;
};

export type RiskScan = {
  confidence: ScanConfidence;
  overall: "insufficient_data" | "low" | "elevated" | "high";
  window: { currentStart: string; previousStart: string; end: string };
  signals: RiskSignal[];
  notAssessed: Array<{ area: string; needs: string }>;
  figures: {
    currentRevenue: number;
    previousRevenue: number;
    currentOrders: number;
    previousOrders: number;
  };
};

const DAY_MS = 24 * 60 * 60 * 1000;
export const SCAN_WINDOW_DAYS = 30;

const SEVERITY_RANK: Record<RiskSeverity, number> = { low: 0, medium: 1, high: 2 };

const NOT_ASSESSED: RiskScan["notAssessed"] = [
  { area: "Cash runway and burn", needs: "cash on hand and monthly expenses (use the runway calculator)" },
  { area: "Unit economics", needs: "cost of goods and acquisition spend; Rearvy only syncs revenue" },
  { area: "Competition", needs: "competitor research, which this scan does not perform" },
  { area: "Legal and regulatory exposure", needs: "knowledge of the owner's industry and licences" },
  { area: "Team and founder alignment", needs: "input from the owner; nothing synced reflects it" },
];

function round(value: number, places = 1) {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

function percent(part: number, whole: number) {
  return whole > 0 ? (part / whole) * 100 : 0;
}

function formatPercent(value: number) {
  return `${round(value)}%`;
}

function sum(values: number[]) {
  return values.reduce((total, value) => total + value, 0);
}

function confidenceFor(orderCount: number): ScanConfidence {
  if (orderCount === 0) return "none";
  if (orderCount < 20) return "low";
  if (orderCount < 100) return "medium";
  return "high";
}

export function scanBusinessRisks(input: {
  orders: RiskOrder[];
  products: RiskProduct[];
  reviews: RiskReview[];
  now?: Date;
}): RiskScan {
  const now = input.now ?? new Date();
  const end = now.getTime();
  const currentStart = end - SCAN_WINDOW_DAYS * DAY_MS;
  const previousStart = currentStart - SCAN_WINDOW_DAYS * DAY_MS;

  const timed = input.orders
    .map((order) => ({ order, time: Date.parse(order.placedAt) }))
    .filter(({ time }) => Number.isFinite(time) && time >= previousStart && time <= end);
  const current = timed.filter(({ time }) => time >= currentStart).map(({ order }) => order);
  const previous = timed.filter(({ time }) => time < currentStart).map(({ order }) => order);

  const currentRevenue = sum(current.map((order) => order.total));
  const previousRevenue = sum(previous.map((order) => order.total));
  const confidence = confidenceFor(timed.length);

  const signals: RiskSignal[] = [];

  // Demand: revenue and order count against the 30 days before.
  if (previous.length >= 5 && previousRevenue > 0) {
    const revenueChange = ((currentRevenue - previousRevenue) / previousRevenue) * 100;
    const orderChange = ((current.length - previous.length) / previous.length) * 100;
    if (revenueChange <= -15) {
      signals.push({
        id: "revenue_decline",
        category: "demand",
        severity: revenueChange <= -30 ? "high" : "medium",
        title: "Revenue is falling",
        evidence: `Revenue is ${formatPercent(Math.abs(revenueChange))} lower than the previous ${SCAN_WINDOW_DAYS} days (${round(currentRevenue, 2)} against ${round(previousRevenue, 2)}) and orders moved ${formatPercent(orderChange)}.`,
        suggestedAction:
          "Find out whether the drop comes from fewer customers, a lower order value, or one product. Check traffic sources and recent changes before spending to fix it.",
      });
    }
  }

  // Customers: dependence on a handful of buyers, and whether anyone comes back.
  const spendByCustomer = new Map<string, { spent: number; orders: number }>();
  for (const order of current) {
    if (!order.customerKey) continue;
    const entry = spendByCustomer.get(order.customerKey) ?? { spent: 0, orders: 0 };
    entry.spent += order.total;
    entry.orders += 1;
    spendByCustomer.set(order.customerKey, entry);
  }
  const identified = Array.from(spendByCustomer.values()).sort((a, b) => b.spent - a.spent);
  const identifiedRevenue = sum(identified.map((customer) => customer.spent));
  if (identified.length >= 3 && identifiedRevenue > 0) {
    const topShare = percent(identified[0].spent, identifiedRevenue);
    const topThreeShare = percent(sum(identified.slice(0, 3).map((customer) => customer.spent)), identifiedRevenue);
    if (topShare >= 40 || topThreeShare >= 70) {
      signals.push({
        id: "customer_concentration",
        category: "customers",
        severity: topShare >= 60 ? "high" : "medium",
        title: "A few customers carry the business",
        evidence: `The largest customer is ${formatPercent(topShare)} of identified revenue and the top three are ${formatPercent(topThreeShare)}, across ${identified.length} customers in the last ${SCAN_WINDOW_DAYS} days.`,
        suggestedAction:
          "Losing one of them would be felt immediately. Line up a second source of demand and check in with the largest accounts.",
      });
    }
  }
  if (identified.length >= 20) {
    const repeatShare = percent(identified.filter((customer) => customer.orders > 1).length, identified.length);
    if (repeatShare < 15) {
      signals.push({
        id: "low_repeat_rate",
        category: "customers",
        severity: repeatShare < 8 ? "high" : "medium",
        title: "Few customers come back",
        evidence: `Only ${formatPercent(repeatShare)} of ${identified.length} customers ordered more than once in the last ${SCAN_WINDOW_DAYS} days.`,
        suggestedAction:
          "Acquisition is carrying the business. Look at what a second order would need: follow-up email, replenishment timing, or a reason to return.",
      });
    }
  }

  // Product: reliance on one item, and best-sellers that cannot be bought.
  const revenueByProduct = new Map<string, number>();
  for (const order of current) {
    for (const item of order.items) {
      revenueByProduct.set(item.title, (revenueByProduct.get(item.title) ?? 0) + item.revenue);
    }
  }
  const itemRevenue = sum(Array.from(revenueByProduct.values()));
  const rankedProducts = Array.from(revenueByProduct.entries()).sort((a, b) => b[1] - a[1]);
  if (rankedProducts.length >= 2 && itemRevenue > 0) {
    const [topTitle, topRevenue] = rankedProducts[0];
    const topShare = percent(topRevenue, itemRevenue);
    if (topShare >= 60) {
      signals.push({
        id: "product_concentration",
        category: "product",
        severity: topShare >= 80 ? "high" : "medium",
        title: "One product is most of the revenue",
        evidence: `"${topTitle}" is ${formatPercent(topShare)} of line-item revenue in the last ${SCAN_WINDOW_DAYS} days.`,
        suggestedAction:
          "Check supply, pricing and reviews for that product first, and decide what the second product line should be.",
      });
    }
  }

  const stockedOut = input.products
    .filter((product) => product.inventory <= 0 && revenueByProduct.has(product.title))
    .map((product) => ({ title: product.title, revenue: revenueByProduct.get(product.title) ?? 0 }))
    .sort((a, b) => b.revenue - a.revenue);
  if (stockedOut.length > 0 && itemRevenue > 0) {
    const lostShare = percent(sum(stockedOut.map((product) => product.revenue)), itemRevenue);
    signals.push({
      id: "stocked_out_sellers",
      category: "operations",
      severity: lostShare >= 25 ? "high" : "medium",
      title: "Products that sold recently are out of stock",
      evidence: `${stockedOut.length} product${stockedOut.length === 1 ? "" : "s"} with sales in the last ${SCAN_WINDOW_DAYS} days now show zero inventory, worth ${formatPercent(lostShare)} of recent line-item revenue. Largest: "${stockedOut[0].title}".`,
      suggestedAction: "Restock or pause ads that send traffic to these products.",
    });
  }

  // Reputation: needs enough reviews that an average means something.
  const ratings = input.reviews.map((review) => review.rating).filter((rating) => rating >= 1 && rating <= 5);
  if (ratings.length >= 10) {
    const average = sum(ratings) / ratings.length;
    if (average < 3.8) {
      signals.push({
        id: "weak_ratings",
        category: "reputation",
        severity: average < 3.3 ? "high" : "medium",
        title: "Customer ratings are weak",
        evidence: `Average rating is ${round(average, 2)} out of 5 across ${ratings.length} reviews.`,
        suggestedAction: "Read the lowest-rated reviews for a shared cause before changing anything else.",
      });
    }
  }

  signals.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);

  const worst = signals.length ? SEVERITY_RANK[signals[0].severity] : -1;
  const overall: RiskScan["overall"] =
    confidence === "none"
      ? "insufficient_data"
      : worst === 2 || signals.filter((signal) => signal.severity === "medium").length >= 3
        ? "high"
        : worst === 1
          ? "elevated"
          : "low";

  return {
    confidence,
    overall,
    window: {
      currentStart: new Date(currentStart).toISOString(),
      previousStart: new Date(previousStart).toISOString(),
      end: now.toISOString(),
    },
    signals,
    notAssessed: NOT_ASSESSED,
    figures: {
      currentRevenue: round(currentRevenue, 2),
      previousRevenue: round(previousRevenue, 2),
      currentOrders: current.length,
      previousOrders: previous.length,
    },
  };
}

export type RunwayVerdict = "self_sustaining" | "critical" | "warning" | "watch" | "comfortable";

export type RunwayResult = {
  verdict: RunwayVerdict;
  netMonthlyBurn: number;
  runwayMonths: number | null;
  cashOutDate: string | null;
  /** Monthly cost reduction that would give twelve months, or 0 when already there. */
  cutNeededForTwelveMonths: number;
  scenarios: Array<{ label: string; netMonthlyBurn: number; runwayMonths: number | null }>;
};

function monthsOfCash(cash: number, netBurn: number) {
  if (netBurn <= 0) return null;
  return round(cash / netBurn, 1);
}

export function computeRunway(input: {
  cashOnHand: number;
  monthlyExpenses: number;
  /** Cash the business takes in each month. Revenue is not margin, so the caller states what actually arrives. */
  monthlyCashIn: number;
  now?: Date;
}): RunwayResult {
  const now = input.now ?? new Date();
  const cash = Math.max(0, input.cashOnHand);
  const netBurn = round(input.monthlyExpenses - input.monthlyCashIn, 2);
  const runwayMonths = monthsOfCash(cash, netBurn);

  let verdict: RunwayVerdict;
  if (netBurn <= 0) verdict = "self_sustaining";
  else if (cash <= 0 || (runwayMonths ?? 0) < 3) verdict = "critical";
  else if ((runwayMonths ?? 0) < 6) verdict = "warning";
  else if ((runwayMonths ?? 0) < 12) verdict = "watch";
  else verdict = "comfortable";

  const cashOutDate =
    runwayMonths === null ? null : new Date(now.getTime() + runwayMonths * 30.4375 * DAY_MS).toISOString().slice(0, 10);

  const scenario = (label: string, cashIn: number) => {
    const burn = round(input.monthlyExpenses - cashIn, 2);
    return { label, netMonthlyBurn: burn, runwayMonths: monthsOfCash(cash, burn) };
  };

  return {
    verdict,
    netMonthlyBurn: netBurn,
    runwayMonths,
    cashOutDate,
    cutNeededForTwelveMonths: netBurn > 0 ? round(Math.max(0, netBurn - cash / 12), 2) : 0,
    scenarios: [
      scenario("Cash in falls 20%", input.monthlyCashIn * 0.8),
      scenario("Cash in falls 40%", input.monthlyCashIn * 0.6),
      scenario("Cash in grows 20%", input.monthlyCashIn * 1.2),
    ],
  };
}
