import assert from "node:assert/strict";
import test from "node:test";
import { buildWorkflowReport } from "./workflow-report";

test("workflow report includes bounded execution details and durable sources", () => {
  const report = buildWorkflowReport({
    executionId: "native-123",
    executionKind: "native",
    prompt: "Compare the latest reports",
    status: "completed",
    summary: "The comparison is ready.",
    confidence: 0.82,
    assumptions: ["Use public sources only."],
    capabilitiesUsed: ["web_research"],
    steps: [
      {
        id: "step_1",
        name: "Search reports",
        status: "succeeded",
        capability: "web_research",
      },
    ],
    researchSources: [
      {
        id: "source_1",
        title: "Quarterly report [official]",
        url: "https://example.com/report?q=latest",
        source: "example.com",
        kind: "page",
        query: "latest reports",
        contentExcerpt: "The public report says the market expanded.",
        observedAt: "2026-09-09T12:00:00.000Z",
      },
      {
        id: "unsafe",
        title: "Unsafe",
        url: "javascript:alert(1)",
      },
    ],
    researchClaims: [
      {
        id: "claim_1",
        claim: "The market expanded.",
        sourceIds: ["source_1", "missing_source"],
        support: "supported",
      },
    ],
    generatedAt: "2026-09-09T12:05:00.000Z",
  });

  assert.match(report, /# Rearvy research report/);
  assert.match(report, /Plan confidence: 82%/);
  assert.ok(report.includes("[Quarterly report \\[official\\]](https://example.com/report?q=latest)"));
  assert.match(report, /The public report says the market expanded\./);
  assert.match(report, /Evidence: \[Quarterly report/);
  assert.doesNotMatch(report, /javascript:/);
});

test("workflow report stays bounded when a source excerpt is oversized", () => {
  const report = buildWorkflowReport({
    executionId: "native-large",
    executionKind: "native",
    prompt: "Bound this report",
    status: "completed",
    steps: [],
    researchSources: [
      {
        id: "source_large",
        title: "Large source",
        url: "https://example.com/large",
        contentExcerpt: "x".repeat(20_000),
      },
    ],
    generatedAt: "2026-09-09T12:00:00.000Z",
  });

  assert.ok(report.length < 3_000);
  assert.ok(report.endsWith("\n"));
});
