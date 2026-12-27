import assert from "node:assert/strict";
import test from "node:test";
import { buildResearchSourceRecords } from "./research-ledger";

test("research ledger keeps bounded public search sources and deduplicates URLs", () => {
  const sources = buildResearchSourceRecords(
    "web_research",
    {
      ok: true,
      query: "rearvy",
      effectiveQuery: "rearvy latest",
      results: [
        {
          title: "Rearvy",
          url: "https://www.rearvy.com/about#team",
          snippet: "A public page.",
          rank: 1,
        },
        {
          title: "Duplicate",
          url: "https://rearvy.com/about#pricing",
          snippet: "Should not be repeated.",
          rank: 2,
        },
      ],
    },
    "2026-09-09T12:00:00.000Z",
  );

  assert.equal(sources.length, 1);
  assert.equal(sources[0].url, "https://www.rearvy.com/about");
  assert.equal(sources[0].query, "rearvy latest");
  assert.equal(sources[0].source, "rearvy.com");
  assert.equal(sources[0].observed_at, "2026-09-09T12:00:00.000Z");
});

test("research ledger records a readable page result with bounded content", () => {
  const sources = buildResearchSourceRecords("web_research", {
    ok: true,
    url: "https://example.com/report",
    title: "Quarterly report",
    content: "A".repeat(5_000),
    fetchedAt: "2026-09-09T12:01:00.000Z",
    fetchMethod: "jina",
  });

  assert.equal(sources.length, 1);
  assert.equal(sources[0].kind, "page");
  assert.equal(sources[0].content_excerpt?.length, 4_000);
  assert.equal(sources[0].fetch_method, "jina");
});

test("research ledger drops failed and private web results", () => {
  assert.deepEqual(
    buildResearchSourceRecords("web_research", {
      ok: false,
      errorCode: "WEB_SEARCH_FAILED",
    }),
    [],
  );

  const sources = buildResearchSourceRecords("web_research", {
    ok: true,
    results: [
      { title: "Local", url: "http://127.0.0.1/admin" },
      { title: "Unsafe", url: "javascript:alert(1)" },
      { title: "Public", url: "https://example.com" },
    ],
  });
  assert.deepEqual(sources.map((source) => source.url), ["https://example.com/"]);
});
