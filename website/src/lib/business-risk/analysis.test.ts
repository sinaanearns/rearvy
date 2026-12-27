import assert from "node:assert/strict";
import test from "node:test";
import { computeRunway, scanBusinessRisks, type RiskOrder } from "./analysis.ts";

const NOW = new Date("2026-10-03T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

function order(daysAgo: number, total: number, customer: string | null, title = "Widget"): RiskOrder {
  return {
    placedAt: new Date(NOW.getTime() - daysAgo * DAY).toISOString(),
    total,
    customerKey: customer,
    items: [{ title, revenue: total }],
  };
}

function spread(count: number, daysAgoStart: number, total: number, prefix: string, title = "Widget") {
  return Array.from({ length: count }, (_, index) => order(daysAgoStart + (index % 25), total, `${prefix}${index}`, title));
}

test("a scan with no orders says it cannot score anything", () => {
  const scan = scanBusinessRisks({ orders: [], products: [], reviews: [], now: NOW });
  assert.equal(scan.confidence, "none");
  assert.equal(scan.overall, "insufficient_data");
  assert.deepEqual(scan.signals, []);
});

test("a steady business raises nothing and still lists what it could not assess", () => {
  const returning = (daysAgo: number, count: number, prefix: string) =>
    Array.from({ length: count }, (_, index) => order(daysAgo + (index % 25), 50, `${prefix}${index % 12}`));
  const orders = [...returning(1, 40, "a"), ...returning(31, 40, "b")];
  const scan = scanBusinessRisks({ orders, products: [], reviews: [], now: NOW });
  assert.equal(scan.overall, "low");
  assert.equal(scan.signals.length, 0);
  assert.ok(scan.notAssessed.some((item) => item.area.startsWith("Cash")));
});

test("a revenue drop of more than 30% is high severity and quotes both figures", () => {
  const orders = [...spread(10, 1, 50, "a"), ...spread(40, 31, 50, "b")];
  const scan = scanBusinessRisks({ orders, products: [], reviews: [], now: NOW });
  const signal = scan.signals.find((item) => item.id === "revenue_decline");
  assert.ok(signal);
  assert.equal(signal.severity, "high");
  assert.match(signal.evidence, /500 against 2000/);
  assert.equal(scan.overall, "high");
});

test("a drop is not raised when the earlier period is too small to compare", () => {
  const orders = [...spread(2, 1, 50, "a"), ...spread(3, 31, 500, "b")];
  const scan = scanBusinessRisks({ orders, products: [], reviews: [], now: NOW });
  assert.equal(scan.signals.some((item) => item.id === "revenue_decline"), false);
});

test("one dominant customer is flagged and anonymous orders are ignored for it", () => {
  const orders = [
    order(2, 900, "big@example.com"),
    order(3, 50, "x@example.com"),
    order(4, 50, "y@example.com"),
    order(5, 5000, null),
    ...spread(20, 31, 100, "p"),
  ];
  const scan = scanBusinessRisks({ orders, products: [], reviews: [], now: NOW });
  const signal = scan.signals.find((item) => item.id === "customer_concentration");
  assert.ok(signal);
  assert.equal(signal.severity, "high");
  assert.match(signal.evidence, /90%/);
});

test("low repeat purchase needs at least twenty customers", () => {
  const few = scanBusinessRisks({ orders: spread(10, 1, 20, "a"), products: [], reviews: [], now: NOW });
  assert.equal(few.signals.some((item) => item.id === "low_repeat_rate"), false);
  const many = scanBusinessRisks({ orders: spread(30, 1, 20, "a"), products: [], reviews: [], now: NOW });
  assert.equal(many.signals.some((item) => item.id === "low_repeat_rate"), true);
});

test("a best-seller at zero stock is flagged, an unsold one is not", () => {
  const orders = [...spread(10, 1, 100, "a", "Hero"), ...spread(5, 2, 10, "b", "Side")];
  const scan = scanBusinessRisks({
    orders,
    products: [
      { title: "Hero", inventory: 0 },
      { title: "Never sold", inventory: 0 },
      { title: "Side", inventory: 40 },
    ],
    reviews: [],
    now: NOW,
  });
  const signal = scan.signals.find((item) => item.id === "stocked_out_sellers");
  assert.ok(signal);
  assert.equal(signal.severity, "high");
  assert.match(signal.evidence, /"Hero"/);
  assert.doesNotMatch(signal.evidence, /Never sold/);
});

test("ratings are judged only once there are ten reviews", () => {
  const orders = spread(10, 1, 20, "a");
  const nine = scanBusinessRisks({ orders, products: [], reviews: Array(9).fill({ rating: 1 }), now: NOW });
  assert.equal(nine.signals.some((item) => item.id === "weak_ratings"), false);
  const ten = scanBusinessRisks({ orders, products: [], reviews: Array(10).fill({ rating: 2 }), now: NOW });
  assert.equal(ten.signals.find((item) => item.id === "weak_ratings")?.severity, "high");
});

test("signals come back most severe first", () => {
  const orders = [...spread(10, 1, 50, "a", "Hero"), ...spread(40, 31, 50, "b", "Hero")];
  const scan = scanBusinessRisks({ orders, products: [], reviews: Array(10).fill({ rating: 3.5 }), now: NOW });
  const ranks = scan.signals.map((item) => ({ low: 0, medium: 1, high: 2 })[item.severity]);
  assert.deepEqual(ranks, [...ranks].sort((a, b) => b - a));
});

test("runway divides cash by net burn and dates the cash-out", () => {
  const result = computeRunway({ cashOnHand: 60_000, monthlyExpenses: 30_000, monthlyCashIn: 20_000, now: NOW });
  assert.equal(result.netMonthlyBurn, 10_000);
  assert.equal(result.runwayMonths, 6);
  assert.equal(result.verdict, "watch");
  assert.equal(result.cashOutDate, "2027-04-04");
  assert.equal(result.cutNeededForTwelveMonths, 5_000);
});

test("runway verdict bands and the no-cash case", () => {
  const band = (cash: number) => computeRunway({ cashOnHand: cash, monthlyExpenses: 10_000, monthlyCashIn: 0, now: NOW }).verdict;
  assert.equal(band(0), "critical");
  assert.equal(band(20_000), "critical");
  assert.equal(band(50_000), "warning");
  assert.equal(band(90_000), "watch");
  assert.equal(band(150_000), "comfortable");
});

test("a business that covers its costs has no cash-out date", () => {
  const result = computeRunway({ cashOnHand: 1_000, monthlyExpenses: 5_000, monthlyCashIn: 5_000, now: NOW });
  assert.equal(result.verdict, "self_sustaining");
  assert.equal(result.runwayMonths, null);
  assert.equal(result.cashOutDate, null);
  assert.equal(result.cutNeededForTwelveMonths, 0);
});

test("what-if cases can turn a self-sustaining business into a burning one", () => {
  const result = computeRunway({ cashOnHand: 30_000, monthlyExpenses: 10_000, monthlyCashIn: 11_000, now: NOW });
  const down = result.scenarios.find((item) => item.label === "Cash in falls 20%");
  assert.ok(down);
  assert.equal(down.netMonthlyBurn, 1_200);
  assert.equal(down.runwayMonths, 25);
});
