import assert from "node:assert/strict";
import test from "node:test";

import { forgetCompanyFactTool, setCompanyFactTool } from "@/lib/ai/tools/company-facts";
import { loadCompanyFactsBlock } from "@/lib/company-facts/store";
import { mentionsValue } from "@/lib/company-facts/sweep";
import { ingestDocument } from "@/lib/knowledge/ingestion-pipeline";
import { KnowledgeLifecycleError, canManageDocument, deleteKnowledgeDocument, listVisibleDocuments, replaceKnowledgeDocument, setKnowledgeDocumentVisibility } from "@/lib/knowledge/lifecycle";
import { retrieveKnowledge } from "@/lib/knowledge/retriever";
import { publicTenant, soloTenant, type TenantContext } from "@/lib/tenancy/context";
import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import { listReceipts, subjectHash, writeReceipt } from "./receipts";

const owner = (id = "acme", userId = "u-boss"): TenantContext => ({ kind: "business", tenantId: id, userId, role: "owner" });
const employee = (id: string, userId: string): TenantContext => ({ kind: "business", tenantId: id, userId, role: "employee" });

/** A tiny deterministic embedder: the vector says which topic words the text contains. */
const TOPICS = ["refund", "shipping", "warranty", "salary"];
const embed = async (text: string) => TOPICS.map((topic) => (text.toLowerCase().includes(topic) ? 1 : 0.01));

function setup() {
  const fake = new InMemoryFirestore();
  return { fake, db: fake.asFirestore() };
}

const search = async (db: ReturnType<typeof setup>["db"], tenant: TenantContext, query: string) =>
  (await retrieveKnowledge({ userId: tenant.userId, query, limit: 5, tenant, db, embed })).map((r) => r.chunk.text);

test("deleting a document removes every chunk, so nothing about it can be found, and returns a receipt without content", async () => {
  const { db } = setup();
  const secret = "The refund window is 30 days and the secret code is TANGERINE-77.";
  const docId = await ingestDocument({ db, embed, userId: "u-boss", tenant: owner(), title: "Policies", sourceType: "text", sourceIdentifier: "m", text: secret });
  assert.equal((await search(db, owner(), "refund")).length > 0, true, "findable before");

  const { receipt, chunksDeleted } = await deleteKnowledgeDocument(db, owner(), docId);
  assert.ok(chunksDeleted >= 1);
  assert.deepEqual(await search(db, owner(), "refund"), [], "gone from search");
  assert.deepEqual(await listVisibleDocuments(db, owner()), [], "gone from the list");

  assert.match(receipt.code, /^RCPT-[0-9A-F]{8}$/);
  const stored = JSON.stringify(await listReceipts(db, "acme"));
  assert.equal(stored.includes("TANGERINE"), false, "a receipt never holds the content");
  assert.equal(stored.includes(docId), false, "nor the raw id, only a salted hash");
  assert.ok(stored.includes(subjectHash("acme", docId)));
});

test("who may delete or edit a document", async () => {
  const { db } = setup();
  const boss = owner();
  const sam = employee("acme", "u-sam");
  const lee = employee("acme", "u-lee");
  const ownerOnly = await ingestDocument({ db, embed, userId: "u-boss", tenant: boss, visibility: "owner", title: "Payroll", sourceType: "text", sourceIdentifier: "m", text: "salary bands" });
  const samsDoc = await ingestDocument({ db, embed, userId: "u-sam", tenant: sam, title: "Sam notes", sourceType: "text", sourceIdentifier: "m", text: "shipping notes" });
  const personal = await ingestDocument({ db, embed, userId: "u-lee", title: "Lee private", sourceType: "text", sourceIdentifier: "m", text: "warranty private" });

  // An owner-only document looks like it does not exist to an employee.
  await assert.rejects(() => deleteKnowledgeDocument(db, sam, ownerOnly), (e: unknown) => e instanceof KnowledgeLifecycleError && e.status === 404);
  // An employee may not remove a colleague's company document, but may remove their own.
  await assert.rejects(() => deleteKnowledgeDocument(db, lee, samsDoc), KnowledgeLifecycleError);
  await deleteKnowledgeDocument(db, sam, samsDoc);
  // Nobody touches someone else's personal document, not even the owner of the business.
  await assert.rejects(() => deleteKnowledgeDocument(db, boss, personal), KnowledgeLifecycleError);
  // Another company and outsiders can do nothing.
  await assert.rejects(() => deleteKnowledgeDocument(db, owner("globex", "u-g"), ownerOnly), KnowledgeLifecycleError);
  await assert.rejects(() => deleteKnowledgeDocument(db, publicTenant("acme"), ownerOnly), KnowledgeLifecycleError);
  await assert.rejects(() => deleteKnowledgeDocument(db, boss, "../etc"), /not valid/);
  // The owner may remove an owner-only one.
  await deleteKnowledgeDocument(db, boss, ownerOnly);

  assert.equal(canManageDocument({ userId: "u-lee" }, soloTenant("u-lee")), true);
  assert.equal(canManageDocument({ userId: "u-lee" }, soloTenant("u-other")), false);
});

test("editing a document: the old text stops being found, the new text is found, and a failure changes nothing", async () => {
  const { db } = setup();
  const docId = await ingestDocument({ db, embed, userId: "u-boss", tenant: owner(), title: "Policy", sourceType: "text", sourceIdentifier: "m", text: "Our warranty lasts two years." });
  assert.equal((await search(db, owner(), "warranty")).length, 1);

  // The embedder fails: nothing is changed.
  await assert.rejects(() => replaceKnowledgeDocument(db, owner(), docId, { text: "Shipping takes a week." }, async () => null), /nothing was changed/);
  assert.equal((await search(db, owner(), "warranty")).length, 1, "the old text is intact after a failed edit");

  const result = await replaceKnowledgeDocument(db, owner(), docId, { text: "Shipping takes a week." }, embed);
  assert.equal(result.chunksRemoved, 1);
  assert.equal(result.receipt.action, "replaced");
  assert.deepEqual(await search(db, owner(), "warranty").then((t) => t.filter((x) => x.includes("warranty"))), []);
  assert.ok((await search(db, owner(), "shipping")).some((t) => t.includes("Shipping takes a week")));
  await assert.rejects(() => replaceKnowledgeDocument(db, owner(), docId, { text: "   " }), /new text/);
});

test("a long document is stored in batches and a failed embedding writes nothing", async () => {
  const { db } = setup();
  const long = Array.from({ length: 900 }, (_, i) => `Paragraph ${i} about refund handling. `.repeat(40)).join("\n\n");
  const docId = await ingestDocument({ db, embed, userId: "u-boss", tenant: owner(), title: "Handbook", sourceType: "text", sourceIdentifier: "m", text: long });
  const chunks = await db.collection("knowledge_chunks").where("documentId", "==", docId).get();
  assert.ok(chunks.size > 400, `a long document spans several batches (${chunks.size} chunks)`);

  let calls = 0;
  const flaky = async (text: string) => (++calls > 3 ? null : embed(text));
  const before = (await db.collection("knowledge_documents").get()).size;
  await assert.rejects(() => ingestDocument({ db, embed: flaky as never, userId: "u-boss", tenant: owner(), title: "Broken", sourceType: "text", sourceIdentifier: "m", text: long }), /embedding/);
  assert.equal((await db.collection("knowledge_documents").get()).size, before, "no half-written document is left");
});

test("memories that repeat a forgotten fact are deleted; a correction only switches them off", async () => {
  const { db } = setup();
  const ctx = { userId: "u-boss", adminDb: db, tenant: owner(), chatId: "c" } as never;
  const run = (t: unknown, input: unknown) => (t as { execute: (i: unknown, o: unknown) => Promise<Record<string, unknown>> }).execute(input, {});
  const memories = db.collection("memories");
  await memories.doc("m1").set({ user_id: "u-boss", content: "Our company is called GYT", is_active: true });
  await memories.doc("m2").set({ user_id: "u-boss", content: "We love sunny weather", is_active: true });
  await memories.doc("m3").set({ user_id: "u-other", content: "GYT is also my cousin's company", is_active: true });

  await run(setCompanyFactTool(ctx), { facts: [{ key: "company_name", value: "GYT" }] });
  const corrected = await run(setCompanyFactTool(ctx), { facts: [{ key: "company_name", value: "UYI" }] });
  assert.equal(corrected.memoriesSwitchedOff, 1);
  assert.equal((await memories.doc("m1").get()).data()?.is_active, false, "the old note no longer contradicts the new name");
  assert.equal((await memories.doc("m2").get()).data()?.is_active, true, "unrelated notes are untouched");
  assert.equal((await memories.doc("m3").get()).data()?.is_active, true, "someone else's notes are never touched");

  await memories.doc("m4").set({ user_id: "u-boss", content: "UYI signed the Acme contract", is_active: true });
  const forgotten = await run(forgetCompanyFactTool(ctx), { key: "company_name" });
  assert.equal(forgotten.memoriesDeleted, 1);
  assert.equal((await memories.doc("m4").get()).exists, false, "forgetting deletes the notes that repeat it");
  assert.match(String(forgotten.receipt), /^RCPT-/);
  assert.equal(await loadCompanyFactsBlock(db, "acme"), "");

  const receipts = JSON.stringify(await listReceipts(db, "acme"));
  assert.equal(receipts.includes("UYI") || receipts.includes("GYT"), false, "receipts never hold the values");
  assert.equal((await listReceipts(db, "acme")).length >= 2, true);
});

test("whole-word matching only", () => {
  assert.equal(mentionsValue("Our company is called GYT.", "GYT"), true);
  assert.equal(mentionsValue("gyt, our firm", "GYT"), true);
  assert.equal(mentionsValue("The GYTE team", "GYT"), false);
  assert.equal(mentionsValue("anything", "ab"), false, "very short values never match");
  assert.equal(mentionsValue("price is $5 (approx)", "$5 (approx)"), true, "special characters are escaped");
});

test("receipts can be listed per company only", async () => {
  const { db } = setup();
  await writeReceipt(db, { tenantId: "acme", userId: "u", kind: "memory", action: "deleted", subject: "x" });
  await writeReceipt(db, { tenantId: "globex", userId: "g", kind: "memory", action: "deleted", subject: "x" });
  assert.equal((await listReceipts(db, "acme")).length, 1);
  assert.notEqual(subjectHash("acme", "x"), subjectHash("globex", "x"), "the same subject hashes differently per company");
});

test("sharing: only the owner changes visibility, and narrowing stops outsiders finding the text at once", async () => {
  const { db } = setup();
  const boss = owner();
  const sam = employee("acme", "u-sam");
  const docId = await ingestDocument({ db, embed, userId: "u-boss", tenant: boss, visibility: "public", title: "Hours", sourceType: "text", sourceIdentifier: "m", text: "Shipping takes three days." });
  assert.equal((await search(db, publicTenant("acme"), "shipping")).length, 1, "public while shared with everyone");

  await assert.rejects(() => setKnowledgeDocumentVisibility(db, sam, docId, "owner"), (e: unknown) => e instanceof KnowledgeLifecycleError && e.status === 403);
  await assert.rejects(() => setKnowledgeDocumentVisibility(db, boss, docId, "everyone" as never), KnowledgeLifecycleError);

  const narrowed = await setKnowledgeDocumentVisibility(db, boss, docId, "staff");
  assert.equal(narrowed.changed, true);
  assert.deepEqual(await search(db, publicTenant("acme"), "shipping"), [], "an outsider no longer finds it");
  assert.equal((await search(db, sam, "shipping")).length, 1, "staff still do");

  const ownerOnly = await setKnowledgeDocumentVisibility(db, boss, docId, "owner");
  assert.equal(ownerOnly.changed, true);
  assert.deepEqual(await search(db, sam, "shipping"), [], "employees lose it too");
  assert.equal((await setKnowledgeDocumentVisibility(db, boss, docId, "owner")).changed, false, "no change, no writes");

  const personal = await ingestDocument({ db, embed, userId: "u-boss", title: "Mine", sourceType: "text", sourceIdentifier: "m", text: "warranty private" });
  await assert.rejects(() => setKnowledgeDocumentVisibility(db, boss, personal, "public"), /never shared/);
});
