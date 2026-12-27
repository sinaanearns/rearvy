import assert from "node:assert/strict";
import test from "node:test";

import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import {
  CompanyFactError,
  MAX_FACTS,
  MAX_HISTORY,
  applyForgetFact,
  applySetFact,
  applyUndoFact,
  emptyDocument,
  isSensitiveKey,
  normalizeFactKey,
  renderFactsBlock,
} from "./facts";
import { factsTenantFor, forgetCompanyFact, loadCompanyFacts, loadCompanyFactsBlock, setCompanyFact, undoCompanyFact } from "./store";

const T = (n: number) => `2026-10-18T10:00:${String(n).padStart(2, "0")}.000Z`;

test("keys are normalised so spelling variants are one fact", () => {
  assert.equal(normalizeFactKey("Company Name"), "company_name");
  assert.equal(normalizeFactKey("company-name"), "company_name");
  assert.equal(normalizeFactKey("  Café  Hours "), "cafe_hours");
  assert.throws(() => normalizeFactKey("   "), CompanyFactError);
  assert.throws(() => normalizeFactKey("x".repeat(80)), CompanyFactError);
});

test("a correction replaces the value instead of adding a second fact", () => {
  let doc = emptyDocument();
  doc = applySetFact(doc, { key: "company_name", value: "GYT", by: "u1", now: T(1) }).document;
  const second = applySetFact(doc, { key: "Company Name", value: "UYI", by: "u1", now: T(2) });
  assert.equal(Object.keys(second.document.facts).length, 1);
  assert.equal(second.document.facts.company_name.value, "UYI");
  assert.equal(second.result.previous, "GYT");
  assert.equal(second.result.created, false);
  assert.equal(second.document.facts.company_name.version, 2);
  assert.equal(second.document.facts.company_name.history[0].value, "GYT");
});

test("saying the same thing again changes nothing", () => {
  const first = applySetFact(emptyDocument(), { key: "owner", value: "Sam", by: "u1", now: T(1) });
  const again = applySetFact(first.document, { key: "owner", value: "Sam", by: "u1", now: T(2) });
  assert.equal(again.result.changed, false);
  assert.equal(again.document, first.document);
});

test("undo puts the previous value back, and undo can be undone", () => {
  let doc = applySetFact(emptyDocument(), { key: "company_name", value: "GYT", by: "u", now: T(1) }).document;
  doc = applySetFact(doc, { key: "company_name", value: "UYI", by: "u", now: T(2) }).document;
  const undone = applyUndoFact(doc, { key: "company_name", by: "u", now: T(3) });
  assert.equal(undone.document.facts.company_name.value, "GYT");
  const redone = applyUndoFact(undone.document, { key: "company_name", by: "u", now: T(4) });
  assert.equal(redone.document.facts.company_name.value, "UYI");
  assert.throws(() => applyUndoFact(applySetFact(emptyDocument(), { key: "a", value: "1", by: "u", now: T(1) }).document, { key: "a", by: "u", now: T(2) }), /nothing to undo/);
  assert.throws(() => applyUndoFact(emptyDocument(), { key: "missing", by: "u", now: T(1) }), /no fact/);
});

test("history is bounded", () => {
  let doc = emptyDocument();
  for (let i = 0; i < MAX_HISTORY + 4; i += 1) doc = applySetFact(doc, { key: "price", value: `v${i}`, by: "u", now: T(i) }).document;
  assert.equal(doc.facts.price.history.length, MAX_HISTORY);
});

test("forgetting removes the value and its whole history, keeping only a hashed receipt", () => {
  let doc = applySetFact(emptyDocument(), { key: "client", value: "Acme Ltd", by: "u", now: T(1) }).document;
  doc = applySetFact(doc, { key: "client", value: "Beta Ltd", by: "u", now: T(2) }).document;
  const gone = applyForgetFact(doc, { key: "client", by: "u", now: T(3) });
  assert.equal(gone.result.removed, true);
  assert.equal(gone.document.facts.client, undefined);
  const stored = JSON.stringify(gone.document);
  assert.equal(stored.includes("Acme"), false, "old values are gone");
  assert.equal(stored.includes("Beta"), false);
  assert.equal(stored.includes('"client"'), false, "even the key is only a hash");
  assert.equal(gone.document.receipts.length, 1);
  assert.equal(applyForgetFact(gone.document, { key: "client", by: "u", now: T(4) }).result.removed, false);
});

test("sensitive keys are flagged and the fact list is capped", () => {
  assert.equal(isSensitiveKey("company_name"), true);
  assert.equal(isSensitiveKey("pricing_plan"), true);
  assert.equal(isSensitiveKey("favourite_colour"), false);
  let doc = emptyDocument();
  for (let i = 0; i < MAX_FACTS; i += 1) doc = applySetFact(doc, { key: `k${i}`, value: "v", by: "u", now: T(1) }).document;
  assert.throws(() => applySetFact(doc, { key: "one_more", value: "v", by: "u", now: T(2) }), /at most/);
  // Changing an existing fact is still fine at the cap.
  assert.doesNotThrow(() => applySetFact(doc, { key: "k1", value: "changed", by: "u", now: T(2) }));
});

test("the prompt block is newest first and bounded", () => {
  let doc = emptyDocument();
  doc = applySetFact(doc, { key: "old", value: "first", by: "u", now: T(1) }).document;
  doc = applySetFact(doc, { key: "new", value: "second", by: "u", now: T(2) }).document;
  assert.equal(renderFactsBlock(doc), "- new: second\n- old: first");
  assert.equal(renderFactsBlock(doc, { maxFacts: 1 }), "- new: second");
  assert.equal(renderFactsBlock(doc, { maxChars: 10 }), "");
});

test("the store: edit in chat, restart, undo, forget, and no secrets", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  const tenant = factsTenantFor("user-1");

  await setCompanyFact(db, tenant, { key: "company_name", value: "GYT", by: "user-1" });
  const changed = await setCompanyFact(db, tenant, { key: "company_name", value: "UYI", by: "user-1", source: "chat-9" });
  assert.equal(changed.previous, "GYT");
  assert.equal(await loadCompanyFactsBlock(db, tenant), "- company_name: UYI");

  const undone = await undoCompanyFact(db, tenant, { key: "company_name", by: "user-1" });
  assert.equal(undone.fact.value, "GYT");

  // Another company never sees it.
  assert.equal(await loadCompanyFactsBlock(db, factsTenantFor("user-2")), "");

  await assert.rejects(() => setCompanyFact(db, tenant, { key: "wifi", value: "password is hunter2-AKIA1234567890ABCDEF", by: "user-1" }), CompanyFactError);

  const removed = await forgetCompanyFact(db, tenant, { key: "company_name", by: "user-1" });
  assert.equal(removed.removed, true);
  assert.equal(await loadCompanyFactsBlock(db, tenant), "");
  const document = await loadCompanyFacts(db, tenant);
  assert.equal(JSON.stringify(document).includes("GYT"), false);
  assert.equal(JSON.stringify(document).includes("UYI"), false);
});
