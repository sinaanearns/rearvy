import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { SCAN_WINDOW_DAYS } from "@/lib/business-risk/analysis";
import { toRiskOrder } from "@/lib/ai/tools/business-risk";
import { summarizeBusiness } from "./business-overview";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ORDERS = 5_000;
const MAX_REVIEWS = 500;

const num = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");

function mostCommonCurrency(rows: Array<Record<string, unknown>>): string | null {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const code = str(row.currency).toUpperCase();
    if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** Reads the owner's synced store data and summarises it. Read-only. */
export async function loadBusinessOverview(db: Firestore, userId: string, now = new Date()) {
  const since = new Date(now.getTime() - SCAN_WINDOW_DAYS * 2 * DAY_MS).toISOString();
  const [orders, products, reviews] = await Promise.all([
    db.collection(COLLECTIONS.ORDERS).where("user_id", "==", userId).where("placed_at", ">=", since).limit(MAX_ORDERS).get(),
    db.collection(COLLECTIONS.PRODUCTS).where("user_id", "==", userId).where("status", "==", "active").get(),
    db.collection(COLLECTIONS.PRODUCT_REVIEWS).where("user_id", "==", userId).limit(MAX_REVIEWS).get(),
  ]);
  const rows = orders.docs.map((doc) => doc.data() as Record<string, unknown>);
  return {
    overview: summarizeBusiness({
      orders: rows.map(toRiskOrder),
      products: products.docs.flatMap((doc) => {
        const data = doc.data() as Record<string, unknown>;
        const title = str(data.title);
        // A product with no tracked inventory has nothing to say about stock.
        return title && data.inventory_quantity !== undefined && data.inventory_quantity !== null ? [{ title, inventory: num(data.inventory_quantity) }] : [];
      }),
      reviews: reviews.docs.map((doc) => ({ rating: num((doc.data() as Record<string, unknown>).rating) })),
      now,
    }),
    currency: mostCommonCurrency(rows),
    truncated: orders.size >= MAX_ORDERS,
  };
}
