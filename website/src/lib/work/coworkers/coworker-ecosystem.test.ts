import assert from "node:assert/strict";
import test from "node:test";
import { inheritedAbilities, relevantQualities, usefulness, type CoworkerReview, type CoworkerQuality } from "./coworker-ecosystem";
import type { Coworker } from "./coworker-model";

const worker = (id: string, abilities: string[] | null) => ({ id, ability_ids: abilities }) as Coworker;
test("breeding retains the intersection of permissions, including explicit none", () => {
  assert.deepEqual(inheritedAbilities(worker("a", ["documents", "web-research"]), worker("b", ["web-research"])), ["web-research"]);
  assert.deepEqual(inheritedAbilities(worker("a", null), worker("b", [])), []);
  assert.equal(inheritedAbilities(worker("a", null), worker("b", null)), null);
});
test("three unhelpful reviews must be distinct tasks, and a later useful task resets retirement", () => {
  const reviews = [1, 2, 3].map((i) => ({ coworker_id: "a", mission_id: "same", useful: false, created_at: `2026-10-0${i}` })) as CoworkerReview[];
  assert.equal(usefulness(reviews, "a").shouldRetire, false);
  reviews.forEach((r, i) => { r.mission_id = `m${i}`; });
  assert.equal(usefulness(reviews, "a").shouldRetire, true);
  reviews.push({ coworker_id: "a", mission_id: "new", useful: true, created_at: "2026-10-04" } as CoworkerReview);
  assert.equal(usefulness(reviews, "a").shouldRetire, false);
});
test("learning is shared or inherited, remains capability scoped, and is capped at five", () => {
  const qualities = Array.from({ length: 8 }, (_, i) => ({ id: `q${i}`, shared: true, ability_id: "documents", lesson: "Verify supplier details", created_at: "2026-10-02" })) as CoworkerQuality[];
  assert.equal(relevantQualities(qualities, worker("a", ["documents"]), "supplier").length, 5);
  assert.equal(relevantQualities(qualities, worker("a", []), "supplier").length, 0);
  qualities.forEach((q) => { q.shared = false; });
  assert.equal(relevantQualities(qualities, worker("a", null), "supplier").length, 0);
  assert.equal(relevantQualities(qualities, { ...worker("a", null), quality_ids: ["q2"] }, "supplier").length, 1);
});
