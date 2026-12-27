import assert from "node:assert/strict";
import test from "node:test";

import type { PresentationResult } from "@/lib/presentations/service";
import { withHeartbeat } from "./presentation";

async function collect(gen: AsyncGenerator<unknown>) {
  const out: any[] = [];
  const stamps: number[] = [];
  for await (const value of gen) {
    out.push(value);
    stamps.push(Date.now());
  }
  return { out, stamps };
}

test("ongoing work emits progress beats before yielding the result", async () => {
  const result: PresentationResult = { ok: false, errorCode: "x", message: "done" };
  let finish!: (value: PresentationResult) => void;
  const work = new Promise<PresentationResult>((resolve) => { finish = resolve; });
  const iterator = withHeartbeat(work, "Writing the slides…", 50);
  const beats = [await iterator.next(), await iterator.next(), await iterator.next()];
  assert.ok(beats.every(({ done, value }) =>
    !done && value.ok === true && value.stage === "working"
  ), "slow work keeps yielding progress");

  finish(result);
  const outcome = await iterator.next();
  assert.equal(outcome.done, false);
  assert.deepEqual(outcome.value, result, "the final yield is the real outcome");
});

test("a failure becomes a result the chat can show, not a thrown error that kills the stream", async () => {
  const { out } = await collect(withHeartbeat(Promise.reject(new Error("model down")), "Working…", 20));
  const last = out.at(-1);
  assert.equal(last.ok, false);
  assert.equal(last.message, "model down");
});

test("instant work yields at most one beat before the result", async () => {
  const done: PresentationResult = { ok: false, errorCode: "x", message: "fast" };
  const { out } = await collect(withHeartbeat(Promise.resolve(done), "Working…", 1000));
  assert.deepEqual(out.at(-1), done);
  assert.ok(out.length <= 2);
});

import { normalizeInput } from "./presentation";
import { hasRecentPresentationWork } from "../presentation-context";

test("a sloppy call from a small model is repaired instead of rejected", () => {
  const input = normalizeInput({
    topic: "ab",
    details: "Route planning rollout for the leadership team",
    slideCount: "6",
    goal: "Decide",
    direction: "MIDNIGHT",
    stage: "deck",
    outline: ["Impact", { title: "Risk", keyPoints: "Driver adoption; Training before peak season" }, { purpose: "no title" }, 42],
    sources: "Acme cut late deliveries by 23%.",
    formats: "pptx",
  });
  assert.equal(input.topic, "Route planning rollout for the leadership team", "a too-short topic falls back to the details");
  assert.equal(input.slideCount, 6);
  assert.equal(input.goal, "decide");
  assert.equal(input.direction, "midnight");
  assert.deepEqual(input.outline.map((s) => s.title), ["Impact", "Risk"], "entries without a title are dropped");
  assert.deepEqual(input.outline[1].keyPoints, ["Driver adoption", "Training before peak season"]);
  assert.deepEqual(input.sources, [{ name: "Source", text: "Acme cut late deliveries by 23%." }]);
  assert.deepEqual(input.formats, ["pptx"]);
  const bad = normalizeInput({ slideCount: "lots", goal: "nonsense", stage: "weird" });
  assert.equal(bad.topic, "Presentation");
  assert.equal(bad.slideCount, undefined);
  assert.equal(bad.goal, undefined);
  assert.equal(bad.stage, undefined);
});

test("presentation tools stay in reach for follow-ups once the chat holds presentation work", () => {
  const outline = { role: "assistant", parts: [{ type: "text", text: "Here is the outline" }, { type: "tool-generatePresentation", state: "output-available" }] };
  assert.equal(hasRecentPresentationWork([{ role: "user", parts: [{ type: "text", text: "make a deck" }] }, outline, { role: "user", parts: [{ type: "text", text: "build it" }] }]), true);
  assert.equal(hasRecentPresentationWork([{ role: "assistant", parts: [{ type: "dynamic-tool", toolName: "revisePresentation" }] }]), true);
  assert.equal(hasRecentPresentationWork([{ role: "user", parts: [{ type: "text", text: "hello" }] }]), false);
  assert.equal(hasRecentPresentationWork(undefined), false);
  const old = [outline, ...Array.from({ length: 12 }, () => ({ role: "user", parts: [{ type: "text", text: "x" }] }))];
  assert.equal(hasRecentPresentationWork(old), false, "only recent messages count");
});
