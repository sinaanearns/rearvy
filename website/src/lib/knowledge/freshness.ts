import type { KnowledgeDocument } from "./types";

export type KnowledgeFreshness = "fresh" | "stale" | "unknown";

const DEFAULT_STALE_AFTER_DAYS = 30;

export function evaluateKnowledgeFreshness(
  document: Pick<KnowledgeDocument, "updatedAt" | "sourceUpdatedAt">,
  now = new Date(),
  staleAfterDays = DEFAULT_STALE_AFTER_DAYS
): KnowledgeFreshness {
  const sourceUpdatedAt = document.sourceUpdatedAt ?? document.updatedAt;
  const timestamp = Date.parse(sourceUpdatedAt);
  if (!Number.isFinite(timestamp)) return "unknown";
  const staleAfterMs = Math.max(staleAfterDays, 1) * 24 * 60 * 60 * 1_000;
  return now.getTime() - timestamp > staleAfterMs ? "stale" : "fresh";
}
