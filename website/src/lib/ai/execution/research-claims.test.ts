import assert from "node:assert/strict";
import test from "node:test";
import {
  buildResearchEvidenceContext,
  normalizeResearchSynthesis,
} from "./research-claims";
import type { ResearchSourceRecord } from "./research-ledger";

test("buildResearchEvidenceContext formats and deduplicates sources", () => {
  const sources: ResearchSourceRecord[] = [
    {
      id: "src_1",
      execution_id: "exec_1",
      step_id: "step_1",
      kind: "page",
      url: "https://example.com/pricing",
      title: "Pricing Guide",
      snippet: "Pricing details.",
      content_excerpt: "Full pricing excerpt.",
      source: "example.com",
      query: null,
      rank: null,
      status: "retrieved",
      observed_at: "2026-09-09T12:00:00.000Z",
      fetched_at: "2026-09-09T12:00:00.000Z",
      fetch_method: "direct",
    },
    {
      id: "src_1",
      execution_id: "exec_1",
      step_id: "step_1",
      kind: "page",
      url: "https://example.com/pricing",
      title: "Pricing Guide Duplicate",
      snippet: null,
      content_excerpt: null,
      source: "example.com",
      query: null,
      rank: null,
      status: "retrieved",
      observed_at: "2026-09-09T12:00:00.000Z",
      fetched_at: "2026-09-09T12:00:00.000Z",
      fetch_method: "direct",
    },
  ];

  const context = buildResearchEvidenceContext(sources);
  assert.ok(context);
  assert.match(context, /Source ID: src_1/);
  assert.match(context, /Title: Pricing Guide/);
  assert.match(context, /URL: https:\/\/example\.com\/pricing/);
  assert.match(context, /Excerpt: Full pricing excerpt\./);
  assert.equal((context.match(/Source ID: src_1/g) || []).length, 1);
});

test("buildResearchEvidenceContext returns null for empty sources", () => {
  assert.equal(buildResearchEvidenceContext([]), null);
});

test("normalizeResearchSynthesis filters out disallowed source IDs and validates claims", () => {
  const allowed = new Set(["src_1", "src_2"]);
  const rawSynthesis = {
    answer: "Rearvy accelerates business operations.",
    claims: [
      {
        claim: "Revenue increased by 18%.",
        source_ids: ["src_1", "src_untrusted"],
        support: "supported",
      },
      {
        claim: "Customer churn was eliminated completely.",
        source_ids: ["src_fake"],
        support: "supported",
      },
      {
        claim: "Competitor pricing has conflicting data.",
        source_ids: ["src_2"],
        support: "conflicting",
      },
    ],
    caveats: ["Preliminary monthly figures."],
  };

  const normalized = normalizeResearchSynthesis(rawSynthesis, allowed);
  assert.equal(normalized.answer, "Rearvy accelerates business operations.");
  assert.equal(normalized.claims.length, 3);

  assert.deepEqual(normalized.claims[0], {
    claim: "Revenue increased by 18%.",
    source_ids: ["src_1"],
    support: "supported",
  });

  assert.deepEqual(normalized.claims[1], {
    claim: "Customer churn was eliminated completely.",
    source_ids: [],
    support: "insufficient",
  });

  assert.deepEqual(normalized.claims[2], {
    claim: "Competitor pricing has conflicting data.",
    source_ids: ["src_2"],
    support: "conflicting",
  });

  assert.deepEqual(normalized.caveats, ["Preliminary monthly figures."]);
});