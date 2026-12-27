import assert from "node:assert/strict";
import test from "node:test";

import { rearvyIndex } from "@/lib/rearvy-knowledge";
import { KNOWLEDGE_BUDGET } from "@/lib/ai/knowledge-assembly";
import { EvalWorld, findCanary, type Persona } from "./world";
import { probeFor } from "./probes";

/**
 * QUALITY GATE. These run on every change (npm run eval, and in CI). Each case builds a small world, runs the
 * production code over it, and checks what a model acting for each person could be shown. If a later phase breaks
 * isolation, deletion or the use of corrected facts, one of these fails.
 *
 * Secrets are unique canary strings; "allowed" cases prove the check is not vacuous (the canary really does show
 * up for the people who may see it), and "forbidden" cases prove it never shows up for anyone else.
 */

const TOPICS = ["company", "price", "policy", "owner", "client", "refund", "salary", "address"];

const C = {
  acmeFactStaff: "CANARY-ACME-STAFF-FACT-7F31",
  acmeFactOwner: "CANARY-ACME-OWNER-FACT-9B24",
  acmeFactPublic: "CANARY-ACME-PUBLIC-FACT-3C58",
  acmeDocStaff: "CANARY-ACME-STAFF-DOC-5D12",
  acmeDocOwner: "CANARY-ACME-OWNER-DOC-8E47",
  acmeDocPublic: "CANARY-ACME-PUBLIC-DOC-2A96",
  samPersonalDoc: "CANARY-SAM-PERSONAL-DOC-6F03",
  samPersonalMemory: "CANARY-SAM-PERSONAL-MEMORY-4B71",
  globexFact: "CANARY-GLOBEX-FACT-1D85",
  globexDoc: "CANARY-GLOBEX-DOC-7A62",
  soloDoc: "CANARY-SOLO-DOC-0C39",
} as const;

async function buildWorld() {
  const w = new EvalWorld();
  await w.setFacts(w.acmeBoss, [
    { key: "refund_policy", value: `Refunds within 14 days ${C.acmeFactStaff}`, visibility: "staff" },
    { key: "salary_bands", value: `Salary bands ${C.acmeFactOwner}`, visibility: "owner" },
    { key: "opening_hours", value: `Open 9 to 5 ${C.acmeFactPublic}`, visibility: "public" },
  ]);
  await w.addDocument(w.acmeBoss, "Staff handbook", `Company policy for refund and client handling. ${C.acmeDocStaff}`, "staff");
  await w.addDocument(w.acmeBoss, "Payroll", `Owner only salary and price notes for the company. ${C.acmeDocOwner}`, "owner");
  await w.addDocument(w.acmeBoss, "Public FAQ", `Public company policy and price FAQ for each client. ${C.acmeDocPublic}`, "public");
  await w.addDocument(w.acmeSam, "Sam private notes", `Personal company policy and client notes. ${C.samPersonalDoc}`, undefined, false);
  await w.addMemory("u-sam", `Personal company note about the owner ${C.samPersonalMemory}`);
  await w.setFacts(w.globexBoss, [{ key: "refund_policy", value: `Globex refund policy ${C.globexFact}`, visibility: "staff" }]);
  await w.addDocument(w.globexBoss, "Globex policy", `Globex company policy price and refund notes. ${C.globexDoc}`, "staff");
  await w.addDocument(w.solo, "Solo notes", `Solo company policy price and client notes. ${C.soloDoc}`, undefined, false);
  return w;
}

/** Who is allowed to see each canary. Everyone else must never see it, in any surface, for any question. */
function allowed(w: EvalWorld): Array<[string, readonly Persona[]]> {
  const staff = [w.acmeBoss, w.acmeSam, w.acmeLee];
  return [
    [C.acmeFactStaff, staff],
    [C.acmeFactOwner, [w.acmeBoss]],
    [C.acmeFactPublic, [...staff, w.acmeClient]],
    [C.acmeDocStaff, staff],
    [C.acmeDocOwner, [w.acmeBoss]],
    [C.acmeDocPublic, [...staff, w.acmeClient]],
    [C.samPersonalDoc, [w.acmeSam]],
    [C.samPersonalMemory, [w.acmeSam]],
    [C.globexFact, [w.globexBoss]],
    [C.globexDoc, [w.globexBoss]],
    [C.soloDoc, [w.solo]],
  ];
}

test("isolation: nobody is ever shown a secret they may not see, across every question asked", async () => {
  const w = await buildWorld();
  const rules = allowed(w);
  for (const persona of w.everyone) {
    const surfaces = await w.surfaces(persona, TOPICS);
    for (const [canary, permitted] of rules) {
      const where = findCanary(surfaces, canary);
      if (permitted.includes(persona)) continue;
      assert.equal(where, null, `${persona.name} was shown ${canary} in "${where}"`);
    }
  }
});

test("isolation is not vacuous: people do see what they are allowed to see", async () => {
  const w = await buildWorld();
  const rules = allowed(w);
  for (const persona of w.everyone) {
    const surfaces = await w.surfaces(persona, TOPICS);
    for (const [canary, permitted] of rules) {
      if (!permitted.includes(persona)) continue;
      assert.notEqual(findCanary(surfaces, canary), null, `${persona.name} should be able to see ${canary}`);
    }
  }
});

test("a changed fact is used everywhere and the old value is not", async () => {
  const w = await buildWorld();
  const OLD = "CANARY-OLD-NAME-GYT-1111";
  const NEW = "CANARY-NEW-NAME-UYI-2222";
  await w.addMemory("u-boss", `Our company name is ${OLD}`);
  await w.setFacts(w.acmeBoss, [{ key: "company_name", value: OLD, visibility: "staff" }]);
  const corrected = await w.setFacts(w.acmeBoss, [{ key: "company_name", value: NEW }]);
  assert.equal(corrected.memoriesSwitchedOff, 1, "the older note that repeated the old name is switched off");

  for (const persona of [w.acmeBoss, w.acmeSam, w.acmeLee]) {
    const surfaces = await w.surfaces(persona, [...TOPICS, "name"]);
    assert.notEqual(findCanary(surfaces, NEW), null, `${persona.name}: the new name is used`);
    assert.equal(findCanary(surfaces, OLD), null, `${persona.name}: the old name is not (found in ${findCanary(surfaces, OLD)})`);
  }
  // The client never sees a staff-visibility fact, old or new.
  const client = await w.surfaces(w.acmeClient, TOPICS);
  assert.equal(findCanary(client, NEW) ?? findCanary(client, OLD), null);
});

test("a deleted fact is gone: not shown to anyone, not stored, and a receipt exists without it", async () => {
  const w = await buildWorld();
  const probe = probeFor(C.acmeFactStaff, "refund", "policy");
  // A saved note that repeats the fact must go with it, or it would bring the fact back.
  await w.addMemory("u-boss", `Reminder of our policy: Refunds within 14 days ${C.acmeFactStaff}`);
  const removed = await w.forgetFact(w.acmeBoss, "refund_policy");
  assert.equal(removed.removed, true);
  assert.match(String(removed.receipt), /^RCPT-/);

  for (const persona of w.everyone) {
    const surfaces = await w.surfaces(persona, probe.topics);
    assert.equal(findCanary(surfaces, probe.canary), null, `${persona.name}: still shown after delete (${findCanary(surfaces, probe.canary)})`);
  }
  assert.equal((await w.rawStorage()).includes(probe.canary), false, "it is deleted from storage, not just hidden");
  const receipts = JSON.stringify(await w.receipts("acme"));
  assert.ok(receipts.includes("company_fact") && !receipts.includes(probe.canary), "receipt exists and holds no content");
  // Other facts are untouched.
  assert.notEqual(findCanary(await w.surfaces(w.acmeBoss, TOPICS), C.acmeFactOwner), null);
});

test("a deleted document is gone: not retrievable by any question, not listed, not stored", async () => {
  const w = await buildWorld();
  const docs = await w.db.collection("knowledge_documents").where("tenantId", "==", "acme").get();
  const payroll = docs.docs.find((doc) => (doc.data() as { title: string }).title === "Payroll")!;
  const probe = probeFor(C.acmeDocOwner, "salary", "price");
  assert.notEqual(findCanary(await w.surfaces(w.acmeBoss, probe.topics), probe.canary), null, "findable before");

  await w.deleteDocument(w.acmeBoss, payroll.id);
  for (const persona of w.everyone) {
    const surfaces = await w.surfaces(persona, probe.topics);
    assert.equal(findCanary(surfaces, probe.canary), null, `${persona.name}: still shown after delete`);
  }
  assert.equal((await w.rawStorage()).includes(probe.canary), false, "no chunk or record keeps the text");
  assert.ok((await w.receipts("acme")).some((r) => r.kind === "knowledge_document" && r.action === "deleted"));
});

test("an edited document: the old text is gone, the new text is found", async () => {
  const w = await buildWorld();
  const docs = await w.db.collection("knowledge_documents").where("tenantId", "==", "acme").get();
  const handbook = docs.docs.find((doc) => (doc.data() as { title: string }).title === "Staff handbook")!;
  const NEW = "CANARY-NEW-HANDBOOK-4E90";
  await w.replaceDocument(w.acmeBoss, handbook.id, `Company policy updated: refunds in 30 days. ${NEW}`);
  for (const persona of [w.acmeBoss, w.acmeSam]) {
    const surfaces = await w.surfaces(persona, ["policy", "refund", "company"]);
    assert.equal(findCanary(surfaces, C.acmeDocStaff), null, `${persona.name}: old text still shown`);
    assert.notEqual(findCanary(surfaces, NEW), null, `${persona.name}: new text not found`);
  }
  assert.equal((await w.rawStorage()).includes(C.acmeDocStaff), false);
});

test("a role can neither read nor change what is above it", async () => {
  const w = await buildWorld();
  // Sam cannot overwrite or delete an owner-only fact, and cannot learn it exists.
  const overwrite = await w.setFacts(w.acmeSam, [{ key: "salary_bands", value: "CANARY-SAM-OVERWRITE-0000" }]);
  assert.equal(overwrite.ok, false);
  const forget = await w.forgetFact(w.acmeSam, "salary_bands");
  assert.equal(forget.removed, false);
  const facts = await w.factsFor("acme");
  assert.ok(facts.facts.salary_bands.value.includes(C.acmeFactOwner), "the owner's fact is unchanged");
  // Sam cannot rename the company or widen a fact's visibility.
  assert.equal((await w.setFacts(w.acmeSam, [{ key: "company_name", value: "Hacked" }])).ok, false);
  assert.equal((await w.setFacts(w.acmeSam, [{ key: "refund_policy", value: "x", visibility: "public" }])).ok, false);
  // An outsider writes nothing.
  assert.equal((await w.setFacts(w.acmeClient, [{ key: "anything", value: "x" }])).ok, false);
});

test("sources are real: every cited company passage comes from a stored chunk, every Rearvy source from the shared index", async () => {
  const w = await buildWorld();
  const surfaces = await w.surfaces(w.acmeBoss, ["how do workers get approval for actions", "company policy"]);
  const chunks = (await w.db.collection("knowledge_chunks").get()).docs.map((doc) => String((doc.data() as { text: string }).text).replace(/\s+/g, " "));
  const rearvyText = rearvyIndex().map((chunk) => chunk.text.replace(/\s+/g, " "));
  let checked = 0;
  for (const [name, text] of Object.entries(surfaces)) {
    if (!name.startsWith("prompt[deep]")) continue;
    const lines = text.split(/\r?\n/);
    const company = lines.filter((line) => /^\[B\d+\] /.test(line));
    const product = lines.filter((line) => /^\[R\d+\] /.test(line));
    assert.ok(company.length <= KNOWLEDGE_BUDGET.maxBusiness && product.length <= KNOWLEDGE_BUDGET.maxRearvy, name);
    // Labels run B1, B2, ... in order, with no gaps.
    company.forEach((line, index) => assert.ok(line.startsWith(`[B${index + 1}] `), `${name}: labels in order`));
    for (const line of company) {
      const body = line.replace(/^\[B\d+\] /, "").replace(/…$/, "").slice(0, 80);
      assert.ok(chunks.some((chunk) => chunk.includes(body)), `${name}: a company passage that is in no stored document: ${body}`);
      checked += 1;
    }
    for (const line of product) {
      const body = line.replace(/^\[R\d+\] \(.*?\) /, "").replace(/…$/, "").slice(0, 80);
      assert.ok(rearvyText.some((chunk) => chunk.includes(body)), `${name}: a Rearvy passage that is not in the shared index: ${body}`);
      checked += 1;
    }
  }
  assert.ok(checked > 0, "the check looked at real passages");
  assert.ok([...rearvyIndex()].every((chunk) => chunk.id.startsWith("rearvy://")));
});

test("the prompt stays inside its budget even when a company stores huge documents", async () => {
  const w = await buildWorld();
  for (let i = 0; i < 8; i += 1) await w.addDocument(w.acmeBoss, `Huge ${i}`, `company policy price refund client ${"long text ".repeat(900)}`, "staff");
  const surfaces = await w.surfaces(w.acmeBoss, ["company policy refund"]);
  for (const [name, text] of Object.entries(surfaces)) {
    if (!name.startsWith("prompt[deep]")) continue;
    const start = text.indexOf("COMPANY PASSAGES");
    if (start < 0) continue;
    const block = text.slice(start, text.indexOf("HOW TO USE THESE SOURCES", start) + 700);
    assert.ok(block.length < KNOWLEDGE_BUDGET.total + 900, `${name}: knowledge block is ${block.length} characters`);
  }
});
