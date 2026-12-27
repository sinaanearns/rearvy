import { assertPublicHttpUrl } from "@/lib/ai/tools/web";

const MAX_SOURCES_PER_STEP = 20;
const MAX_TITLE_CHARS = 400;
const MAX_SNIPPET_CHARS = 1_200;
const MAX_CONTENT_CHARS = 4_000;

export type ResearchSourceKind = "search_result" | "page";

export interface ResearchSourceRecordDraft {
  kind: ResearchSourceKind;
  url: string;
  title: string;
  source: string;
  snippet: string | null;
  content_excerpt: string | null;
  query: string | null;
  rank: number | null;
  status: "retrieved";
  observed_at: string;
  fetched_at: string | null;
  fetch_method: string | null;
}

export interface ResearchSourceRecord extends ResearchSourceRecordDraft {
  id: string;
  execution_id: string;
  step_id: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function boundedString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function normalizePublicUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;

  try {
    const url = new URL(assertPublicHttpUrl(value));
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function hostnameForUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function sourceKey(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hostname = parsed.hostname.replace(/^www\./i, "");
    return parsed.toString();
  } catch {
    return url;
  }
}

function observedTimestamp(value?: string): string {
  if (value && Number.isFinite(new Date(value).getTime())) return value;
  return new Date().toISOString();
}

function buildDraft(
  kind: ResearchSourceKind,
  source: Record<string, unknown>,
  context: {
    query: string | null;
    rank: number | null;
    observedAt: string;
  },
): ResearchSourceRecordDraft | null {
  const url = normalizePublicUrl(source.url);
  if (!url) return null;

  const title = boundedString(source.title, MAX_TITLE_CHARS) ?? url;
  const content = boundedString(source.content, MAX_CONTENT_CHARS);
  const fetchedAt = boundedString(source.fetchedAt, 80);
  const fetchMethod = boundedString(source.fetchMethod, 40);

  return {
    kind,
    url,
    title,
    source: hostnameForUrl(url),
    snippet: boundedString(source.snippet, MAX_SNIPPET_CHARS),
    content_excerpt: content,
    query: context.query,
    rank: context.rank,
    status: "retrieved",
    observed_at: context.observedAt,
    fetched_at: fetchedAt,
    fetch_method: fetchMethod,
  };
}

/** Extracts bounded, public source records from a web tool result. */
export function buildResearchSourceRecords(
  stepType: string,
  result: unknown,
  observedAt?: string,
): ResearchSourceRecordDraft[] {
  if (!isRecord(result) || result.ok === false) return [];

  const observed = observedTimestamp(observedAt);
  const query =
    boundedString(result.effectiveQuery, 500) ?? boundedString(result.query, 500);
  const rawResults = Array.isArray(result.results) ? result.results : [];
  const drafts: ResearchSourceRecordDraft[] = [];
  const seen = new Set<string>();

  for (const [index, rawResult] of rawResults.entries()) {
    if (!isRecord(rawResult)) continue;
    const draft = buildDraft("search_result", rawResult, {
      query,
      rank: typeof rawResult.rank === "number" ? rawResult.rank : index + 1,
      observedAt: observed,
    });
    if (!draft) continue;

    const key = `${draft.kind}:${sourceKey(draft.url)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    drafts.push(draft);
    if (drafts.length >= MAX_SOURCES_PER_STEP) return drafts;
  }

  if (drafts.length === 0 && stepType === "web_research") {
    const pageDraft = buildDraft("page", result, {
      query,
      rank: null,
      observedAt: observed,
    });
    if (pageDraft) drafts.push(pageDraft);
  }

  return drafts.slice(0, MAX_SOURCES_PER_STEP);
}
