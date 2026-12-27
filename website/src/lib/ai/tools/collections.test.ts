import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeRazorpayMethod,
  summarizeCollectionsDataset,
} from "./collections-shared.ts";

test("returns zero totals when no collection data exists", () => {
  const summary = summarizeCollectionsDataset({
    shopifyOrders: [],
    razorpayPayments: [],
  });

  assert.equal(summary.currency, "INR");
  assert.equal(summary.shopifyTotal, 0);
  assert.equal(summary.razorpayTotal, 0);
  assert.equal(summary.combinedTotal, 0);
  assert.deepEqual(summary.channelSegments, []);
  assert.deepEqual(summary.methodSegments, []);
  assert.deepEqual(summary.daySegments, []);
});

test("combines Shopify and Razorpay collections without counting failed or pending payments", () => {
  const summary = summarizeCollectionsDataset({
    shopifyOrders: [
      {
        total_price: 1200,
        currency: "INR",
        financial_status: "paid",
        placed_at: "2026-03-01T10:00:00.000Z",
      },
      {
        total_price: 400,
        currency: "INR",
        financial_status: "pending",
        placed_at: "2026-03-01T12:00:00.000Z",
      },
      {
        total_price: 250,
        currency: "INR",
        financial_status: "refunded",
        placed_at: "2026-03-02T10:00:00.000Z",
      },
    ],
    razorpayPayments: [
      {
        amount: 700,
        amount_refunded: 0,
        currency: "INR",
        status: "captured",
        method: "upi",
        created_at_source: "2026-03-01T09:00:00.000Z",
        captured_at: "2026-03-01T09:00:00.000Z",
      },
      {
        amount: 500,
        amount_refunded: 100,
        currency: "INR",
        status: "refunded",
        method: "card",
        created_at_source: "2026-03-02T09:00:00.000Z",
        captured_at: "2026-03-02T09:00:00.000Z",
      },
      {
        amount: 999,
        amount_refunded: 0,
        currency: "INR",
        status: "failed",
        method: "wallet",
        created_at_source: "2026-03-02T10:00:00.000Z",
        captured_at: null,
      },
    ],
  });

  assert.equal(summary.shopifyTotal, 1200);
  assert.equal(summary.razorpayTotal, 1100);
  assert.equal(summary.combinedTotal, 2300);
  assert.deepEqual(summary.channelSegments, [
    {
      label: "Shopify",
      amount: 1200,
      percentage: (1200 / 2300) * 100,
    },
    {
      label: "Razorpay",
      amount: 1100,
      percentage: (1100 / 2300) * 100,
    },
  ]);
  assert.deepEqual(
    summary.methodSegments.map((segment) => ({
      method: segment.method,
      amount: segment.amount,
    })),
    [
      { method: "upi", amount: 700 },
      { method: "card", amount: 400 },
    ]
  );
  assert.deepEqual(summary.daySegments, [
    {
      label: "2026-03-01",
      total: 1900,
      shopify: 1200,
      razorpay: 700,
    },
    {
      label: "2026-03-02",
      total: 400,
      shopify: 0,
      razorpay: 400,
    },
  ]);
});

test("normalizes unsupported Razorpay methods into other", () => {
  assert.equal(normalizeRazorpayMethod("upi"), "upi");
  assert.equal(normalizeRazorpayMethod("card"), "card");
  assert.equal(normalizeRazorpayMethod("netbanking"), "netbanking");
  assert.equal(normalizeRazorpayMethod("wallet"), "wallet");
  assert.equal(normalizeRazorpayMethod("emi"), "other");
  assert.equal(normalizeRazorpayMethod(null), "other");
});

// ---- the overview keeps working while the composite index is missing -------

import type { ToolContext } from "../types";
import { getCollectionsOverview } from "./collections.ts";

type Doc = Record<string, unknown>;

/** A tiny Firestore: equality filters work, a range filter fails like a missing index. */
function fakeDb(data: Record<string, Doc[]>, calls: { rangeQueries: number; fallbackReads: number }) {
  const query = (name: string, filters: Array<[string, string, unknown]>) => ({
    where(field: string, op: string, value: unknown) {
      return query(name, [...filters, [field, op, value]]);
    },
    limit() {
      return query(name, filters);
    },
    async get() {
      if (filters.some(([, op]) => op !== "==")) {
        calls.rangeQueries += 1;
        throw Object.assign(new Error("9 FAILED_PRECONDITION: The query requires an index. You can create it here: https://console.firebase.google.com/x"), { code: 9 });
      }
      calls.fallbackReads += 1;
      const rows = (data[name] ?? []).filter((row) => filters.every(([field, , value]) => row[field] === value));
      return { docs: rows.map((row) => ({ data: () => row })) };
    },
  });
  return { collection: (name: string) => query(name, []) };
}

test("collections still answer, for the right owner only, while the index is missing", async () => {
  const calls = { rangeQueries: 0, fallbackReads: 0 };
  const db = fakeDb(
    {
      orders: [
        { user_id: "owner", total_price: 1000, currency: "INR", financial_status: "paid", placed_at: "2026-09-10T10:00:00.000Z" },
        { user_id: "owner", total_price: 500, currency: "INR", financial_status: "paid", placed_at: "2026-08-01T10:00:00.000Z" },
        { user_id: "someone-else", total_price: 99999, currency: "INR", financial_status: "paid", placed_at: "2026-09-10T11:00:00.000Z" },
      ],
      razorpay_payments: [
        { user_id: "owner", amount: 250, currency: "INR", status: "captured", method: "upi", created_at_source: "2026-09-12T10:00:00.000Z" },
        { user_id: "someone-else", amount: 77777, currency: "INR", status: "captured", method: "upi", created_at_source: "2026-09-12T10:00:00.000Z" },
      ],
      integrations: [{ user_id: "owner", provider: "shopify", status: "connected" }],
    },
    calls
  );
  const ctx = { userId: "owner", adminDb: db } as unknown as ToolContext;
  const result = (await getCollectionsOverview(ctx).execute!(
    { periodStart: "2026-09-01", periodEnd: "2026-09-30" },
    { toolCallId: "t", messages: [] }
  )) as { combinedTotal: number; shopifyTotal: number; razorpayTotal: number; previousPeriod: { shopifyTotal: number } };

  assert.ok(calls.rangeQueries > 0, "the indexed query was tried first");
  assert.ok(calls.fallbackReads > 0, "and the fallback answered");
  assert.equal(result.shopifyTotal, 1000, "only the owner's order inside the period");
  assert.equal(result.razorpayTotal, 250);
  assert.equal(result.combinedTotal, 1250, "another user's 99,999 and 77,777 never appear");
  assert.equal(result.previousPeriod.shopifyTotal, 0, "the previous 30 days hold only an older order outside it");
});
