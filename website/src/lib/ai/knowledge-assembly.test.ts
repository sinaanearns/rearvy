import assert from "node:assert/strict";
import test from "node:test";

import { rearvyIndex, retrieveRearvyKnowledge, significantWords, stem } from "@/lib/rearvy-knowledge";
import { KNOWLEDGE_BUDGET, SOURCE_RULES, assembleKnowledge, clip } from "./knowledge-assembly";
import { buildSystemPrompt, type LoadedSystemPromptContext } from "./system-prompt";

const passage = (n: number, text: string) => ({ id: `chunk-${n}`, documentId: `doc-${n}`, text });

test("Rearvy knowledge: found for questions about Rearvy, absent for everything else", () => {
  const ids = (q: string) => retrieveRearvyKnowledge(q).map((m) => m.id);
  assert.ok(ids("how do workers get approval for actions").includes("rearvy://feature/work-and-approvals"));
  assert.ok(ids("can rearvy remember things about my business").includes("rearvy://feature/memory"));
  assert.ok(ids("what does rearvy cost").includes("rearvy://about/plans-and-availability"));
  for (const unrelated of ["write me a poem about the sea", "what is the capital of france", "refund policy for my customers", "", "a"]) {
    assert.deepEqual(ids(unrelated), [], unrelated);
  }
  assert.equal(stem("approvals"), "approval");
  assert.equal(stem("policies"), "policy");
  assert.deepEqual(significantWords("The quick approvals"), ["quick", "approval"]);
});

test("the shared Rearvy layer holds product knowledge only, never company data", () => {
  const index = rearvyIndex();
  assert.ok(index.length >= 15);
  assert.ok(index.every((chunk) => chunk.id.startsWith("rearvy://")), "every source is a Rearvy source");
  assert.equal(new Set(index.map((chunk) => chunk.id)).size, index.length, "ids are unique and stable");
  // Built from the repository's public documentation only: no listing of another business is in it.
  assert.equal(index.some((chunk) => chunk.id.includes("listing") || chunk.id.includes("business/")), false);
  assert.equal(index.some((chunk) => /Listed businesses|### .* \(listed\)/.test(chunk.text)), false);
});

test("the block: company passages first, then Rearvy, then the rules for which to trust", () => {
  const out = assembleKnowledge({
    query: "how do workers get approval for actions",
    business: [passage(1, "Our refunds take 5 days."), passage(2, "Shipping is free over 50.")],
  });
  const company = out.block.indexOf("COMPANY PASSAGES");
  const rearvy = out.block.indexOf("REARVY PRODUCT KNOWLEDGE");
  const rules = out.block.indexOf("HOW TO USE THESE SOURCES");
  assert.ok(company >= 0 && company < rearvy && rearvy < rules, "company, then Rearvy, then the rules");
  assert.match(out.block, /\[B1\] Our refunds take 5 days\./);
  assert.match(out.block, /\[R1\] \(/);
  assert.deepEqual(out.business.map((p) => p.label), ["B1", "B2"]);
  assert.ok(out.rearvy.length >= 1);
  assert.match(SOURCE_RULES, /company source/);
  assert.match(SOURCE_RULES, /Both beat your general knowledge/);
});

test("nothing relevant means nothing added, and the model is told not to guess", () => {
  assert.equal(assembleKnowledge({ query: "write me a poem about the sea" }).block, "");
  assert.equal(assembleKnowledge({ query: null }).block, "");
  const onlyCompany = assembleKnowledge({ query: "poem", business: [passage(1, "Our office is in Pune.")] });
  assert.ok(onlyCompany.block.includes("[B1]") && !onlyCompany.block.includes("REARVY PRODUCT KNOWLEDGE"));
  assert.match(onlyCompany.block, /say so rather than guessing/);
});

test("the block is bounded, and long company documents cannot push out Rearvy's own answer", () => {
  const huge = Array.from({ length: 8 }, (_, i) => passage(i, `Paragraph ${i}. ` + "very long company text ".repeat(400)));
  const out = assembleKnowledge({ query: "how do workers get approval for actions", business: huge });
  assert.ok(out.block.length <= KNOWLEDGE_BUDGET.total + 80, `stays inside the budget (${out.block.length})`);
  assert.ok(out.business.length <= KNOWLEDGE_BUDGET.maxBusiness);
  assert.ok(out.rearvy.length >= 1, "Rearvy keeps its reserved room");
  assert.ok(out.block.split("\n").every((line) => line.length <= KNOWLEDGE_BUDGET.perPassage + 60 || line.startsWith("HOW TO USE")), "each passage is clipped");
  assert.equal(clip("alpha beta gamma delta", 12).endsWith("…"), true);
  assert.equal(clip("short", 12), "short");
});

test("the prompt carries the facts, then the sources, and the sources replace the plain chunk list", () => {
  const context: LoadedSystemPromptContext = {
    integrations: [],
    websites: [],
    memories: [],
    companyFacts: "- company_name: UYI",
    knowledge: ["Our refunds take 5 days."],
    assembledKnowledge: assembleKnowledge({ query: "how do workers get approval", business: [passage(1, "Our refunds take 5 days.")] }).block,
    project: null,
    projectTemplateAddon: null,
  };
  for (const responseMode of ["deep", "compact"] as const) {
    const prompt = buildSystemPrompt({ context, responseMode });
    const facts = prompt.indexOf("COMPANY FACTS");
    const sources = prompt.indexOf("COMPANY PASSAGES");
    assert.ok(facts >= 0 && sources > facts, `${responseMode}: facts, then sources`);
    assert.equal(prompt.includes("RELEVANT ORGANIZATIONAL KNOWLEDGE CHUNKS"), false, `${responseMode}: no second, unlabelled copy`);
    assert.equal(prompt.split("Our refunds take 5 days.").length - 1, 1, `${responseMode}: the passage appears once`);
  }
  // Callers that only supply the older plain list still work.
  const legacy = buildSystemPrompt({ context: { ...context, assembledKnowledge: undefined }, responseMode: "deep" });
  assert.match(legacy, /RELEVANT ORGANIZATIONAL KNOWLEDGE CHUNKS/);
});
