import assert from "node:assert/strict";
import test from "node:test";

import { buildDefinition, manual, runDefinition } from "../test-support";

const REPORT = "Acme reduced late deliveries by 23% in 2025 after adopting route planning software.";

const outline = JSON.stringify({
  sections: [
    { title: "Late deliveries", purpose: "The result", keyPoints: ["Late deliveries fell 23%"], sourceRefs: ["s1#1"] },
    { title: "Next steps", purpose: "What follows", keyPoints: ["Roll out to all regions"], sourceRefs: [] },
  ],
  assumptions: [],
});

/** Answers each kind of call the step makes: the outline first, then one reply per slide. */
function model(prompt: string): string {
  if (prompt.includes("Plan the body")) return outline;
  if (prompt.includes('"title":"Late deliveries"')) return JSON.stringify({ slide: { layout: "stat", title: "Late deliveries", stat: { value: "23%", label: "Fewer late deliveries" }, sourceRefs: ["s1#1"], notes: "Cite the report." } });
  return JSON.stringify({ slide: { layout: "closing", title: "Next steps", bullets: ["Roll out to all regions"] } });
}

function definition() {
  return buildDefinition(
    [
      manual("Start"),
      { name: "Deck", type: "ai.presentation", parameters: { topic: "Weekly review", sources: "{{ $json.report }}", slideCount: 6, attach: "pptx" } },
    ],
    [{ from: "Start", to: "Deck" }]
  );
}

test("ai.presentation builds a deck from the item's data and reports what needs review", async () => {
  const result = await runDefinition(definition(), { items: [{ json: { report: REPORT } }], fake: { ai: { text: model } } });
  assert.equal(result.status, "success", result.error?.message);
  const out = result.resultItems[0].json.presentation as Record<string, any>;
  assert.equal(out.title, "Weekly review");
  assert.equal(out.slideCount, 4, "title, two sections and a closing slide");
  assert.deepEqual(out.flaggedSlides, [], "every slide with content is cited or exempt");
  assert.equal(out.slides[1].needsReview, false, "the 23% figure is in the cited source");
  assert.equal(out.slides[1].layout, "stat");
  assert.equal(Buffer.from(out.file.base64, "base64").subarray(0, 2).toString("latin1"), "PK");
  assert.equal(result.resultItems[0].json.report, REPORT, "input fields are kept");
});

test("ai.presentation fails the run clearly when the model returns nothing usable", async () => {
  const result = await runDefinition(definition(), { items: [{ json: { report: REPORT } }], fake: { ai: { text: () => "I cannot do that" } } });
  assert.equal(result.status, "failed");
  assert.match(result.error?.message ?? "", /presentation step failed/i);
});
