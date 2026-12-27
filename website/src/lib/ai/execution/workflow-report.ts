export type WorkflowReportStep = {
  id: string;
  name: string;
  status: string;
  capability?: string;
  connectorName?: string;
  operationName?: string;
  error?: string;
};

export type WorkflowReportSource = {
  id: string;
  title: string;
  url: string;
  source?: string;
  snippet?: string;
  contentExcerpt?: string;
  query?: string;
  kind?: "search_result" | "page";
  rank?: number | null;
  observedAt?: string;
  fetchedAt?: string;
  fetchMethod?: string;
};

export type WorkflowReportClaim = {
  id: string;
  claim: string;
  sourceIds: string[];
  support: "supported" | "conflicting" | "insufficient";
};

export type WorkflowReportInput = {
  executionId: string;
  executionKind: "connector" | "native";
  prompt: string;
  status: string;
  summary?: string;
  confidence?: number;
  assumptions?: string[];
  capabilitiesUsed?: string[];
  steps: WorkflowReportStep[];
  researchSources?: WorkflowReportSource[];
  researchClaims?: WorkflowReportClaim[];
  generatedAt?: string;
};

const MAX_REPORT_CHARS = 120_000;
const MAX_STEPS = 100;
const MAX_SOURCES = 50;
const MAX_CLAIMS = 30;
const MAX_ASSUMPTIONS = 20;
const MAX_CAPABILITIES = 40;
const MAX_FIELD_CHARS = 2_000;
const MAX_SOURCE_EXCERPT_CHARS = 2_000;
const MAX_SOURCES_PER_CLAIM_FOR_REPORT = 6;

function cleanText(value: unknown, maxLength = MAX_FIELD_CHARS): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, maxLength);
}

function inlineMarkdown(value: unknown, maxLength = MAX_FIELD_CHARS): string {
  return cleanText(value, maxLength)
    .replace(/\\/g, "\\\\")
    .replace(/([\[\]`])/g, "\\$1")
    .replace(/\n+/g, " ");
}

function safeSourceUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;

  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString().replace(/([\\)])/g, "\\$1");
  } catch {
    return null;
  }
}

function sourceExcerpt(source: WorkflowReportSource): string {
  return cleanText(
    source.contentExcerpt || source.snippet,
    MAX_SOURCE_EXCERPT_CHARS,
  );
}

function boundedList(values: string[] | undefined, limit: number): string[] {
  return (values ?? [])
    .map((value) => inlineMarkdown(value))
    .filter(Boolean)
    .slice(0, limit);
}

function appendSection(lines: string[], heading: string, value: string | undefined) {
  const normalized = cleanText(value);
  if (!normalized) return;
  lines.push(`## ${heading}`, "", normalized, "");
}

/** Builds a bounded, local Markdown report from a completed or reviewable run. */
export function buildWorkflowReport(input: WorkflowReportInput): string {
  const generatedAt = cleanText(input.generatedAt) || new Date().toISOString();
  const sources = (input.researchSources ?? [])
    .map((source) => ({ ...source, safeUrl: safeSourceUrl(source.url) }))
    .filter((source): source is typeof source & { safeUrl: string } => Boolean(source.safeUrl))
    .slice(0, MAX_SOURCES);
  const sourcesById = new Map(sources.map((source) => [source.id, source]));
  const claims = (input.researchClaims ?? []).slice(0, MAX_CLAIMS);
  const steps = input.steps.slice(0, MAX_STEPS);
  const lines: string[] = [
    "# Rearvy research report",
    "",
    `Generated: ${inlineMarkdown(generatedAt, 80)}`,
    `Execution: ${inlineMarkdown(input.executionId, 200)}`,
    `Execution type: ${inlineMarkdown(input.executionKind, 40)}`,
    `Status: ${inlineMarkdown(input.status, 80)}`,
    `Request: ${inlineMarkdown(input.prompt)}`,
    "",
  ];

  if (typeof input.confidence === "number" && Number.isFinite(input.confidence)) {
    const confidence = Math.max(0, Math.min(1, input.confidence));
    lines.push(`Plan confidence: ${Math.round(confidence * 100)}%`, "");
  }

  appendSection(lines, "Summary", input.summary);

  const assumptions = boundedList(input.assumptions, MAX_ASSUMPTIONS);
  if (assumptions.length > 0) {
    lines.push("## Plan assumptions", "", ...assumptions.map((value) => `- ${value}`), "");
  }

  const capabilities = boundedList(input.capabilitiesUsed, MAX_CAPABILITIES);
  if (capabilities.length > 0) {
    lines.push("## Capabilities used", "", ...capabilities.map((value) => `- ${value}`), "");
  }

  lines.push("## Steps", "");
  if (steps.length === 0) {
    lines.push("No execution steps were recorded.", "");
  } else {
    for (const [index, step] of steps.entries()) {
      const detail = [
        step.capability,
        step.connectorName,
        step.operationName,
      ]
        .map((value) => inlineMarkdown(value, 300))
        .filter(Boolean)
        .join(" · ");
      const error = inlineMarkdown(step.error, 1_000);
      lines.push(
        `${index + 1}. **${inlineMarkdown(step.name || step.id)}** — ${inlineMarkdown(step.status, 80)}`,
        detail ? `   - ${detail}` : "",
        error ? `   - Error: ${error}` : "",
      );
    }
    lines.push("");
  }

  lines.push(`## Findings (${claims.length})`, "");
  if (claims.length === 0) {
    lines.push("No claim-level synthesis records were produced.", "");
  } else {
    for (const [index, claim] of claims.entries()) {
      const claimText = inlineMarkdown(claim.claim);
      const support = inlineMarkdown(claim.support, 40);
      const evidence = (claim.sourceIds ?? [])
        .map((sourceId) => sourcesById.get(sourceId))
        .filter((source): source is typeof source & { safeUrl: string } => Boolean(source?.safeUrl))
        .slice(0, MAX_SOURCES_PER_CLAIM_FOR_REPORT);
      lines.push(`${index + 1}. ${claimText}`, `   - Support: ${support}`);
      if (evidence.length === 0) {
        lines.push("   - Evidence: No matching source record was recorded.");
      } else {
        lines.push(
          `   - Evidence: ${evidence
            .map((source) => `[${inlineMarkdown(source.title || source.url)}](${source.safeUrl})`)
            .join(", ")}`,
        );
      }
      lines.push("");
    }
  }

  lines.push(`## Sources (${sources.length})`, "");
  if (sources.length === 0) {
    lines.push("No durable public web sources were recorded for this execution.", "");
  } else {
    for (const [index, source] of sources.entries()) {
      const title = inlineMarkdown(source.title || source.url);
      const sourceName = inlineMarkdown(source.source, 300);
      const kind = inlineMarkdown(source.kind, 40);
      const rank = typeof source.rank === "number" ? `, rank ${source.rank}` : "";
      lines.push(`${index + 1}. [${title}](${source.safeUrl})`);
      lines.push(`   - ${[sourceName, kind].filter(Boolean).join(" · ") || "Public source"}${rank}`);
      if (source.query) lines.push(`   - Query: ${inlineMarkdown(source.query, 500)}`);
      if (source.observedAt) lines.push(`   - Observed: ${inlineMarkdown(source.observedAt, 80)}`);
      if (source.fetchedAt) lines.push(`   - Fetched: ${inlineMarkdown(source.fetchedAt, 80)}`);
      if (source.fetchMethod) lines.push(`   - Fetch method: ${inlineMarkdown(source.fetchMethod, 80)}`);
      const excerpt = sourceExcerpt(source);
      if (excerpt) {
        lines.push(
          "   - Excerpt:",
          ...excerpt.split("\n").map((line) => `     > ${inlineMarkdown(line, 500)}`),
        );
      }
      lines.push("");
    }
  }

  const report = lines.join("\n").trimEnd();
  if (report.length <= MAX_REPORT_CHARS) return `${report}\n`;

  return `${report.slice(0, MAX_REPORT_CHARS - 80).trimEnd()}\n\n[Report truncated by Rearvy at ${MAX_REPORT_CHARS} characters.]\n`;
}
