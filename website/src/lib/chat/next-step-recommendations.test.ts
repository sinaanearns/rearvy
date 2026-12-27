import assert from "node:assert/strict";
import test from "node:test";

import { NEXT_STEP_RULES, pickNextStep } from "./next-step-recommendations";

test("a finished deck suggests automating it or writing a brief, never an outline", () => {
  const deck = { toolName: "generatePresentation", output: { ok: true, stage: "deck" } };
  const step = pickNextStep([deck], "m1");
  assert.ok(step && ["deck-automate", "deck-brief"].includes(step.id));
  assert.equal(pickNextStep([{ toolName: "generatePresentation", output: { ok: true, stage: "outline" } }], "m1"), null, "an outline still awaits approval");
  assert.equal(pickNextStep([{ toolName: "generatePresentation", output: { ok: true, stage: "working" } }], "m1"), null, "progress beats get nothing");
});

test("failed or unfinished work gets no suggestion", () => {
  assert.equal(pickNextStep([{ toolName: "generateDocument", output: { ok: false, message: "failed" } }]), null);
  assert.equal(pickNextStep([{ toolName: "getRevenue", output: { type: "error" } }]), null);
  assert.equal(pickNextStep([]), null);
  assert.equal(pickNextStep([{ toolName: "someToolWithNoRule", output: { ok: true } }]), null);
});

test("the last feature a reply used decides, and an earlier failure does not hide a later success", () => {
  const step = pickNextStep(
    [
      { toolName: "generateMap", output: { ok: true } },
      { toolName: "generateDocument", output: { ok: true } },
    ],
    "m2"
  );
  assert.equal(step?.id, "document-to-deck");
  const skipFailure = pickNextStep(
    [
      { toolName: "generateDocument", output: { ok: true } },
      { toolName: "searchWeb", output: { ok: false } },
    ],
    "m2"
  );
  assert.equal(skipFailure?.id, "document-to-deck");
});

test("features with several ideas rotate by message, deterministically", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 40; i += 1) seen.add(pickNextStep([{ toolName: "getRevenue", output: { ok: true } }], `message-${i}`)?.id ?? "none");
  assert.deepEqual([...seen].sort(), ["data-to-deck", "data-watch"]);
  assert.equal(
    pickNextStep([{ toolName: "getRevenue", output: {} }], "same")?.id,
    pickNextStep([{ toolName: "getRevenue", output: {} }], "same")?.id
  );
});

test("every suggestion is a complete, self-contained message", () => {
  const ids = new Set<string>();
  for (const rule of NEXT_STEP_RULES) {
    assert.ok(rule.tools.length > 0 && rule.steps.length > 0);
    for (const step of rule.steps) {
      assert.ok(!ids.has(step.id), `duplicate id ${step.id}`);
      ids.add(step.id);
      assert.ok(step.title && step.description && step.cta, step.id);
      assert.ok(step.prompt.length > 15 && step.prompt.length < 220, `${step.id} prompt length`);
      assert.ok(!/\b(above|earlier)\b.*\bhttps?:/i.test(step.prompt), "no dangling links");
    }
  }
});
