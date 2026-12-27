import "server-only";

import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { aiCompletionService } from "@/lib/ai/model-router";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { firecrawlScrapeUrl, firecrawlSearch, isFirecrawlConfigured } from "@/lib/firecrawl/client";
import { createCompetitorService, type CompetitorStore } from "./competitor-service";
import { SnapshotSchema, SuggestionSchema, type CompetitorRecord } from "./competitors";

/** Competitors, and a small per-day counter, in one server-only collection. */
export function createFirestoreCompetitorStore(db: Firestore): CompetitorStore {
  const collection = db.collection(COLLECTIONS.INSIGHT_COMPETITORS);
  const usageId = (userId: string, day: string) => `usage_${createHash("sha256").update(userId).update("\0").update(day).digest("hex").slice(0, 40)}`;
  return {
    async list(userId) {
      const snapshot = await collection.where("userId", "==", userId).limit(50).get();
      return snapshot.docs
        .map((doc) => doc.data() as CompetitorRecord & { kind?: string })
        .filter((data) => data.kind !== "usage")
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },
    async get(userId, id) {
      const snapshot = await collection.doc(id).get();
      const data = snapshot.data() as (CompetitorRecord & { kind?: string }) | undefined;
      return data && data.userId === userId && data.kind !== "usage" ? data : null;
    },
    async save(record) {
      await collection.doc(record.id).set(record);
    },
    async remove(userId, id) {
      const snapshot = await collection.doc(id).get();
      const data = snapshot.data();
      if (!snapshot.exists || data?.userId !== userId || data?.kind === "usage") return false;
      await collection.doc(id).delete();
      return true;
    },
    async readsToday(userId, day) {
      const snapshot = await collection.doc(usageId(userId, day)).get();
      const count = snapshot.data()?.count;
      return typeof count === "number" ? count : 0;
    },
    async recordRead(userId, day) {
      const reference = collection.doc(usageId(userId, day));
      await db.runTransaction(async (transaction) => {
        const current = (await transaction.get(reference)).data()?.count;
        transaction.set(reference, { kind: "usage", userId, day, count: (typeof current === "number" ? current : 0) + 1 });
      });
    },
  };
}

export class CompetitorsNotConfiguredError extends Error {
  constructor() {
    super("Competitor tracking needs web reading, which is not set up on this deployment yet.");
    this.name = "CompetitorsNotConfiguredError";
  }
}

export function competitorServiceFor(userId: string) {
  if (!isFirecrawlConfigured()) throw new CompetitorsNotConfiguredError();
  return createCompetitorService({
    store: createFirestoreCompetitorStore(adminDb),
    scrape: async (url) => {
      const result = await firecrawlScrapeUrl(url, { formats: ["markdown"], onlyMainContent: true, timeout: 30 });
      const text = result.success ? result.data?.markdown : undefined;
      return text ? { ok: true, text } : { ok: false, error: result.error ?? "no content" };
    },
    search: async (query) => {
      const response = await firecrawlSearch(query, { limit: 10 });
      const data = response.data;
      const items = Array.isArray(data) ? data : data?.web ?? [];
      return items.map((item) => ({ title: item.title ?? "", url: item.url, description: item.description ?? "" }));
    },
    generate: async ({ system, prompt, schema }) => {
      const result =
        schema === "snapshot"
          ? await aiCompletionService.generateObject({ task: "workflow_reasoning", schema: SnapshotSchema, system, prompt, userId, timeoutMs: 45_000, maxCostTier: "low", cache: false })
          : await aiCompletionService.generateObject({ task: "workflow_reasoning", schema: SuggestionSchema, system, prompt, userId, timeoutMs: 45_000, maxCostTier: "low", cache: false });
      return result.object;
    },
    now: () => new Date(),
  });
}
