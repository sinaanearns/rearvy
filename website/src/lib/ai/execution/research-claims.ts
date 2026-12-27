import { z } from "zod";
import type { ResearchSourceRecord } from "./research-ledger";

const MAX_CLAIM_CHARS = 1_200;
const MAX_CAVEAT_CHARS = 600;
const MAX_CLAIMS = 30;
const MAX_CAVEATS = 12;
const MAX_SOURCES_PER_CLAIM = 6;
const MAX_EVIDENCE_CHARS = 24_000;

export const ResearchClaimSupportSchema = z.enum([
  "supported",
  "conflicting",
  "insufficient",
]);

export const ResearchClaimSchema = z.object({
  claim: z.string().trim().min(1).max(MAX_CLAIM_CHARS),
  source_ids: z
    .array(z.string().trim().min(1).max(160))
    .max(MAX_SOURCES_PER_CLAIM),
  support: ResearchClaimSupportSchema,
});

export const ResearchSynthesisSchema = z.object({
  answer: z.string().trim().min(1).max(12_000),
  claims: z.array(ResearchClaimSchema).max(MAX_CLAIMS),
  caveats: z
    .array(z.string().trim().min(1).max(MAX_CAVEAT_CHARS))
    .max(MAX_CAVEATS),
});

export type ResearchClaimSupport = z.infer<typeof ResearchClaimSupportSchema>;

export type ResearchClaimDraft = {
  claim: string;
  source_ids: string[];
  support: ResearchClaimSupport;
};

export interface ResearchClaimRecord extends ResearchClaimDraft {
  id: string;
  execution_id: string;
  step_id: string;
  claim_index: number;
  created_at: string;
  updated_at: string;
}

export type ResearchSynthesis = {
  answer: string;
  claims: ResearchClaimDraft[];
  caveats: string[];
};

function cleanText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, maxLength);
}

function boundedSourceText(source: ResearchSourceRecord): string {
  const excerpt = source.content_excerpt || source.snippet || "";
  return cleanText(excerpt, 1_200).replace(/\n+/g, " ");
}

/**
 * Gives a synthesis model stable source IDs instead of asking it to reproduce
 * URLs from memory. Only the sources declared by dependent retrieval steps are
 * included, and every field is bounded before entering the model context.
 */
export function buildResearchEvidenceContext(
  sources: readonly ResearchSourceRecord[],
): string | null {
  if (sources.length === 0) return null;

  const seen = new Set<string>();
  const entries: string[] = [];
  for (const source of sources) {
    if (seen.has(source.id)) continue;
    seen.add(source.id);
    const excerpt = boundedSourceText(source);
    entries.push(
      [
        `Source ID: ${cleanText(source.id, 160)}`,
        `Title: ${cleanText(source.title, 400)}`,
        `URL: ${cleanText(source.url, 2_000)}`,
        `Publisher: ${cleanText(source.source, 300)}`,
        excerpt ? `Excerpt: ${excerpt}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    );
    if (entries.join("\n\n").length >= MAX_EVIDENCE_CHARS) break;
  }

  return entries.length > 0
    ? entries.join("\n\n").slice(0, MAX_EVIDENCE_CHARS)
    : null;
}

/**
 * Validates model-selected source IDs against the current execution ledger.
 * Unknown IDs are discarded and the claim becomes insufficiently supported,
 * which prevents a model from manufacturing a citation that looks real.
 */
export function normalizeResearchSynthesis(
  value: unknown,
  allowedSourceIds: ReadonlySet<string>,
): ResearchSynthesis {
  const record = value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
  const answer = cleanText(record.answer, 12_000) || "The research synthesis did not return an answer.";
  const rawClaims = Array.isArray(record.claims) ? record.claims : [];
  const claims: ResearchClaimDraft[] = [];

  for (const rawClaim of rawClaims.slice(0, MAX_CLAIMS)) {
    if (!rawClaim || typeof rawClaim !== "object" || Array.isArray(rawClaim)) continue;
    const claimRecord = rawClaim as Record<string, unknown>;
    const claim = cleanText(claimRecord.claim, MAX_CLAIM_CHARS);
    if (!claim) continue;

    const sourceIds = Array.isArray(claimRecord.source_ids)
      ? [...new Set(
          claimRecord.source_ids
            .filter((sourceId): sourceId is string => typeof sourceId === "string")
            .map((sourceId) => sourceId.trim())
            .filter((sourceId) => allowedSourceIds.has(sourceId)),
        )].slice(0, MAX_SOURCES_PER_CLAIM)
      : [];
    const requestedSupport = claimRecord.support;
    const support: ResearchClaimSupport =
      requestedSupport === "conflicting" && sourceIds.length > 0
        ? "conflicting"
        : requestedSupport === "supported" && sourceIds.length > 0
          ? "supported"
          : "insufficient";

    claims.push({ claim, source_ids: sourceIds, support });
  }

  const caveats = Array.isArray(record.caveats)
    ? record.caveats
        .map((caveat) => cleanText(caveat, MAX_CAVEAT_CHARS))
        .filter(Boolean)
        .slice(0, MAX_CAVEATS)
    : [];

  return { answer, claims, caveats };
}
