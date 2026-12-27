import assert from "node:assert/strict";
import test from "node:test";

import { renderDeckDocument, renderSlideHtml, SLIDE_CSS } from "./render";
import { runDeck, runOutline } from "./service";
import { chooseTemplate, isTemplateId, TEMPLATE_IDS, TEMPLATES } from "./templates";
import { themeFor } from "./themes";
import { deckSchema } from "./types";
import type { PresentationModel } from "./generate";

test("the template is chosen from what the request is about", () => {
  const pick = (topic: string, audience = "", goal?: "inform" | "persuade" | "report" | "teach" | "decide") => chooseTemplate({ topic, audience, goal }).id;
  assert.equal(pick("Series A raise", "investors", "persuade"), "pitch");
  assert.equal(pick("Q3 results", "leadership team", "report"), "report", "results and quarters outweigh the audience");
  assert.equal(pick("Onboarding for new hires", "", "teach"), "classroom");
  assert.equal(pick("Our new analytics feature launch", "customers"), "launch");
  assert.equal(pick("The story of how we started", "", "inform"), "story");
  assert.equal(pick("Strategy for next year", "the board", "decide"), "boardroom");
  assert.equal(pick("Chickens", "", "teach"), "classroom", "with no keyword the goal decides");
  assert.equal(pick("Chickens"), "boardroom", "and a calm default beats a guess");
});

test("an explicit choice always wins, and unknown names are ignored", () => {
  assert.equal(chooseTemplate({ topic: "Series A raise", audience: "investors", template: "classroom" }).id, "classroom");
  assert.equal(chooseTemplate({ topic: "Series A raise", audience: "investors", template: "nonsense" }).id, "pitch");
  assert.ok(isTemplateId("pitch") && !isTemplateId("Pitch") && !isTemplateId(undefined));
});

test("every template is complete and uses real layouts and directions", () => {
  const layouts = ["bullets", "cards", "process", "stats", "stat", "two-column", "quote", "closing"];
  for (const id of TEMPLATE_IDS) {
    const template = TEMPLATES[id];
    assert.equal(template.id, id);
    assert.ok(template.name && template.bestFor && template.voice.length > 20);
    assert.ok(themeFor(template.direction).name, `${id} direction`);
    for (const layout of [...template.layouts.many, ...template.layouts.few]) assert.ok(layouts.includes(layout), `${id}: ${layout}`);
    assert.ok(template.layouts.many.length >= 3 && template.layouts.few.length >= 3, `${id} has enough variety`);
  }
});

const slideReply = (patch: Record<string, unknown>) => JSON.stringify({ slide: { layout: "bullets", title: "T", bullets: ["A point"], ...patch } });
const OUTLINE = JSON.stringify({
  sections: [
    { title: "One", purpose: "p", keyPoints: ["a", "b", "c", "d"], sourceRefs: [] },
    { title: "Two", purpose: "p", keyPoints: ["a", "b", "c", "d"], sourceRefs: [] },
    { title: "Three", purpose: "p", keyPoints: ["a", "b", "c", "d"], sourceRefs: [] },
  ],
  assumptions: [],
});

function recordingModel() {
  const hints: string[] = [];
  const model: PresentationModel = {
    async generateText(request) {
      if (request.prompt.includes("Plan the body")) return OUTLINE;
      hints.push(request.prompt.match(/Preferred layout: (\w[\w-]*)/)?.[1] ?? "?");
      return slideReply({});
    },
  };
  return { model, hints };
}

test("each template leans on its own layouts and carries its look and motion into the result", async () => {
  const pitch = recordingModel();
  const a = await runDeck(pitch.model, { topic: "Series A raise", audience: "investors", goal: "persuade" }, {});
  const classroom = recordingModel();
  const b = await runDeck(classroom.model, { topic: "Onboarding for new hires", goal: "teach" }, {});
  assert.ok(a.ok && a.stage === "deck" && b.ok && b.stage === "deck");
  if (!(a.ok && a.stage === "deck" && b.ok && b.stage === "deck")) return;

  assert.equal(a.template.id, "pitch");
  assert.equal(a.template.motion, "rise");
  assert.equal(a.direction, "midnight", "the template sets the look when none was asked for");
  assert.equal(b.template.id, "classroom");
  assert.equal(b.direction, "paper");

  assert.deepEqual(pitch.hints.slice(0, 3), ["stats", "cards", "process"], "pitch decks open on big numbers");
  assert.deepEqual(classroom.hints.slice(0, 3), ["process", "cards", "bullets"], "classroom decks lean on steps");

  const forced = await runDeck(recordingModel().model, { topic: "Series A raise", audience: "investors", template: "story", direction: "rearvy" }, {});
  assert.ok(forced.ok && forced.stage === "deck");
  if (forced.ok && forced.stage === "deck") {
    assert.equal(forced.template.id, "story");
    assert.equal(forced.direction, "rearvy", "an explicit look beats the template's");
  }
});

test("the outline names the template so the owner can switch it before building", async () => {
  const outline = await runOutline(recordingModel().model, { topic: "Quarterly results", audience: "the board", goal: "report" });
  assert.ok(outline.ok && outline.stage === "outline");
  if (outline.ok && outline.stage === "outline") {
    assert.equal(outline.template.id, "report");
    assert.match(outline.assumptions[0], /Template: Report/);
    assert.match(outline.assumptions[0], /switch/);
  }
});

test("motion is opt-in: still by default, animated only for the slide being viewed", () => {
  const deck = deckSchema.parse({
    title: "Deck",
    slides: [
      { layout: "cards", title: "Cards", items: [{ title: "A", body: "a" }, { title: "B", body: "b" }] },
      { layout: "title", title: "Hello" },
    ],
  });
  const theme = themeFor("rearvy");
  assert.ok(!renderSlideHtml(deck.slides[0], { theme, index: 0 }).includes("data-motion"), "thumbnails and print do not animate");
  assert.match(renderSlideHtml(deck.slides[0], { theme, index: 0, motion: "zoom" }), /data-motion="zoom"/);
  assert.ok(!renderDeckDocument(deck, "rearvy").includes("IntersectionObserver"), "no motion script without motion");
  const animated = renderDeckDocument(deck, "rearvy", { motion: "morph" });
  assert.match(animated, /data-motion="morph"/);
  assert.match(animated, /IntersectionObserver/, "each slide plays as it scrolls into view");
  assert.match(SLIDE_CSS, /prefers-reduced-motion:reduce/, "people who ask for less motion get none");
  assert.match(SLIDE_CSS, /@media print\{\.slide\[data-motion\]/, "print stays still");
});
