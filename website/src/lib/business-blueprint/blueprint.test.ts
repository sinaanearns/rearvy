import assert from "node:assert/strict";
import test from "node:test";

import { ROLE_PRESETS } from "@/lib/work/coworkers/coworker-presets";
import { BASIC_QUESTIONS, GENERIC_PACK, INDUSTRY_PACKS, buildBlueprint, classifyBusiness } from "./blueprint";

test("every pack hires only real role presets and schedules a competitor watch", () => {
  const presets = new Set(ROLE_PRESETS.map((preset) => preset.id));
  for (const pack of [...INDUSTRY_PACKS, GENERIC_PACK]) {
    assert.ok(pack.team.length > 0, pack.id);
    for (const id of pack.team) assert.ok(presets.has(id), `${pack.id} hires unknown preset ${id}`);
    assert.ok(pack.routines.some((routine) => routine.name === "Competitor watch"), `${pack.id} has no competitor watch`);
    assert.ok(pack.competitorAngles.length > 0, pack.id);
  }
  assert.equal(new Set(INDUSTRY_PACKS.map((pack) => pack.id)).size, INDUSTRY_PACKS.length, "pack ids are unique");
});

test("the business type is recognised from a sentence", () => {
  const cases: Array<[string, string]> = [
    ["We run a bakery and coffee shop in Leeds", "food"],
    ["I sell handmade candles on Etsy and Shopify", "retail"],
    ["A marketing agency for dentists", "agency"],
    ["B2B SaaS platform with a public API", "software"],
    ["Family dental clinic with two dentists", "health"],
    ["Estate agent selling and letting property", "realestate"],
    ["Plumbing and electrician contractor", "trades"],
    ["Online coding bootcamp and tutoring", "education"],
    ["Small accounting and tax practice", "finance"],
    ["Wholesale distribution and warehouse in Karachi", "logistics"],
  ];
  for (const [text, expected] of cases) assert.equal(classifyBusiness(text).pack.id, expected, text);
});

test("matching is by whole word, so an unrelated word does not misclassify", () => {
  assert.equal(classifyBusiness("We make snapshots of happy memories").pack.id, "general", "'app' inside 'happy' is not 'app'");
  assert.equal(classifyBusiness("").confidence, 0);
  assert.equal(classifyBusiness("a thing nobody can name").pack.id, "general");
});

test("a blueprint asks only what is missing, in basics-first order", () => {
  const fresh = buildBlueprint({ description: "We run a bakery" });
  assert.equal(fresh.industry.id, "food");
  assert.deepEqual(fresh.missingFacts.slice(0, BASIC_QUESTIONS.length).map((q) => q.key), BASIC_QUESTIONS.map((q) => q.key));
  assert.ok(fresh.missingFacts.some((q) => q.key === "service_types"), "industry question included");

  const partly = buildBlueprint({ description: "We run a bakery", knownFactKeys: ["company_name", "OWNER", "pricing"] });
  const missing = partly.missingFacts.map((q) => q.key);
  for (const key of ["company_name", "owner", "pricing"]) assert.equal(missing.includes(key), false, `${key} is not asked again`);
  assert.deepEqual(partly.knownFacts.sort(), ["company_name", "owner", "pricing"]);
});

test("a complete business has nothing to ask, and the plan still lists team, routines and competitors", () => {
  const known = [...BASIC_QUESTIONS.map((q) => q.key), "service_types", "bestsellers"];
  const plan = buildBlueprint({ description: "bakery", knownFactKeys: known });
  assert.deepEqual(plan.missingFacts, []);
  assert.match(plan.nextSteps[0], /Nothing is missing/);
  assert.ok(plan.team.length >= 3 && plan.routines.length >= 3);
  assert.match(plan.competitorWatch.instructions, /competitors/i);
  assert.ok(plan.nextSteps.some((step) => /competitors/.test(step)));
});

test("an explicit industry overrides detection; an unknown one falls back to the detected plan", () => {
  assert.equal(buildBlueprint({ description: "we run a bakery", industry: "software" }).industry.id, "software");
  assert.equal(buildBlueprint({ description: "we run a bakery", industry: "nonsense" }).industry.id, "food");
});
