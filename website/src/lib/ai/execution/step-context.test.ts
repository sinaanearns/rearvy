import assert from "node:assert/strict";
import test from "node:test";
import { buildDependencyEvidence, buildReasoningPrompt } from "./step-context";

test("dependency evidence includes only declared completed steps", () => {
  const evidence = buildDependencyEvidence(
    { dependencies: ["research", "missing"] },
    new Map<string, unknown>([
      ["research", { results: [{ title: "Source", url: "https://example.com" }] }],
      ["unrelated", "should not be included"],
    ])
  );

  assert.match(evidence ?? "", /research/);
  assert.match(evidence ?? "", /https:\/\/example\.com/);
  assert.doesNotMatch(evidence ?? "", /should not be included/);
  assert.doesNotMatch(evidence ?? "", /missing/);
});

test("reasoning prompts carry bounded dependent evidence and citation guidance", () => {
  const prompt = buildReasoningPrompt(
    {
      description: "Summarize the research.",
      input: { prompt: "Compare the findings." },
      dependencies: ["search"],
    },
    new Map([["search", { results: [{ url: "https://example.com", snippet: "Evidence" }] }]])
  );

  assert.match(prompt, /Compare the findings\./);
  assert.match(prompt, /Evidence from completed dependent steps/);
  assert.match(prompt, /https:\/\/example\.com/);
  assert.match(prompt, /preserve and cite the URLs/);
});

test("dependency evidence is bounded for large tool output", () => {
  const evidence = buildDependencyEvidence(
    { dependencies: ["large"] },
    new Map([["large", "x".repeat(30_000)]])
  );

  assert.ok(evidence);
  assert.ok(evidence.length <= 12_000);
  assert.match(evidence, /evidence truncated by Rearvy/);
});
