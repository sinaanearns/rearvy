import assert from "node:assert/strict";
import test from "node:test";

import type { BusinessRecord, MemberRecord } from "@/lib/business-accounts/service";
import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import {
  CompanyFactError,
  applyForgetFact,
  applySetFact,
  applyUndoFact,
  emptyDocument,
  renderFactsBlock,
} from "@/lib/company-facts/facts";
import { factsTenantFor, loadCompanyFactsBlock, setCompanyFacts } from "@/lib/company-facts/store";
import { chunkIsVisible, retrieveKnowledge } from "@/lib/knowledge/retriever";
import { tenantFieldsFor } from "@/lib/knowledge/ingestion-pipeline";
import type { KnowledgeChunk } from "@/lib/knowledge/types";
import { publicTenant, resolveTenantContext, soloTenant, type TenantContext } from "./context";
import { canSee, canWrite, normalizeVisibility, visibilitiesFor } from "./visibility";

const NOW = "2026-10-18T10:00:00.000Z";
const owner = (businessId: string, userId = `${businessId}-owner`): TenantContext => ({ kind: "business", tenantId: businessId, userId, role: "owner" });
const employee = (businessId: string, userId: string): TenantContext => ({ kind: "business", tenantId: businessId, userId, role: "employee" });

test("visibility: who can read and who can write", () => {
  assert.deepEqual(visibilitiesFor("owner"), ["owner", "staff", "public"]);
  assert.deepEqual(visibilitiesFor("employee"), ["staff", "public"]);
  assert.deepEqual(visibilitiesFor("public"), ["public"]);
  assert.equal(canSee("employee", "owner"), false);
  assert.equal(canSee("public", "staff"), false);
  assert.equal(canSee("employee", "all"), true, 'old records saying "all" mean staff');
  assert.equal(normalizeVisibility("nonsense"), "owner", "anything unknown is treated as the most private");
  assert.equal(canWrite("owner", "owner"), true);
  assert.equal(canWrite("employee", "staff"), true);
  assert.equal(canWrite("employee", "owner"), false);
  assert.equal(canWrite("employee", "staff", { sensitive: true }), false);
  assert.equal(canWrite("public", "public"), false);
});

const business = (status: "active" | "suspended" = "active") => ({ id: "acme", status }) as unknown as BusinessRecord;
const member = (overrides: Partial<MemberRecord> = {}) =>
  ({ id: "acme__sam", uid: "u-sam", businessId: "acme", role: "employee", status: "active", ...overrides }) as unknown as MemberRecord;

test("tenant resolution: a business context only comes from a verified, active membership", async () => {
  const lookup = (m: MemberRecord | null, b: BusinessRecord | null) => ({ getMember: async () => m, getBusiness: async () => b });
  const claims = { businessId: "acme", role: "employee", memberId: "acme__sam" };

  assert.deepEqual(await resolveTenantContext({ uid: "u-sam", claims, lookup: lookup(member(), business()) }), {
    kind: "business", tenantId: "acme", userId: "u-sam", role: "employee",
  });
  // No claims: a person acting alone.
  assert.deepEqual(await resolveTenantContext({ uid: "u-x", claims: null, lookup: lookup(null, null) }), soloTenant("u-x"));
  // A forged business claim for a business they are not a member of.
  assert.deepEqual(await resolveTenantContext({ uid: "u-evil", claims: { ...claims }, lookup: lookup(member(), business()) }), soloTenant("u-evil"));
  // Removed or disabled member, suspended business, or a role that no longer matches: back to solo.
  assert.deepEqual(await resolveTenantContext({ uid: "u-sam", claims, lookup: lookup(member({ status: "disabled" } as never), business()) }), soloTenant("u-sam"));
  assert.deepEqual(await resolveTenantContext({ uid: "u-sam", claims, lookup: lookup(member(), business("suspended")) }), soloTenant("u-sam"));
  assert.deepEqual(await resolveTenantContext({ uid: "u-sam", claims: { ...claims, role: "owner" }, lookup: lookup(member(), business()) }), soloTenant("u-sam"));
  // A lookup that throws never grants anything.
  const broken = { getMember: async () => { throw new Error("db down"); }, getBusiness: async () => business() };
  assert.deepEqual(await resolveTenantContext({ uid: "u-sam", claims, lookup: broken }), soloTenant("u-sam"));
});

test("facts: each role sees only what it may, and cannot touch what it cannot see", () => {
  let doc = emptyDocument();
  doc = applySetFact(doc, { key: "pricing_plan", value: "Gold 99 per month", by: "o", now: NOW, role: "owner", visibility: "owner" }).document;
  doc = applySetFact(doc, { key: "office_hours", value: "9 to 5", by: "o", now: NOW, role: "owner", visibility: "public" }).document;
  doc = applySetFact(doc, { key: "team_lunch", value: "Fridays", by: "o", now: NOW, role: "owner" }).document;

  assert.equal(renderFactsBlock(doc, { role: "owner" }).split("\n").length, 3);
  const staff = renderFactsBlock(doc, { role: "employee" });
  assert.ok(staff.includes("office_hours") && staff.includes("team_lunch"));
  assert.equal(staff.includes("pricing_plan") || staff.includes("Gold"), false, "an employee never sees owner-only facts");
  assert.equal(renderFactsBlock(doc, { role: "public" }), "- office_hours: 9 to 5", "an outsider sees public facts only");

  // An owner-only fact looks absent to an employee: it can be neither read, replaced, undone nor deleted.
  assert.throws(() => applySetFact(doc, { key: "pricing_plan", value: "Free for all", by: "e", now: NOW, role: "employee" }), CompanyFactError);
  assert.throws(() => applyUndoFact(doc, { key: "pricing_plan", by: "e", now: NOW, role: "employee" }), /no fact/);
  assert.equal(applyForgetFact(doc, { key: "pricing_plan", by: "e", now: NOW, role: "employee" }).result.removed, false);
  assert.ok(doc.facts.pricing_plan, "and it is still there");
});

test("facts: employees add ordinary facts but not sensitive ones, and cannot widen visibility", () => {
  let doc = applySetFact(emptyDocument(), { key: "company_name", value: "UYI", by: "o", now: NOW, role: "owner" }).document;
  assert.throws(() => applySetFact(doc, { key: "company_name", value: "Hacked Ltd", by: "e", now: NOW, role: "employee" }), /owner/);
  assert.throws(() => applySetFact(doc, { key: "owner_phone", value: "123", by: "e", now: NOW, role: "employee" }), /owner/, "a new sensitive fact needs the owner too");
  const ok = applySetFact(doc, { key: "favourite_snack", value: "chai", by: "e", now: NOW, role: "employee" });
  assert.equal(ok.result.created, true);
  assert.equal(ok.result.fact.visibility, "staff");
  // Only the owner may make something public or owner-only.
  assert.throws(() => applySetFact(ok.document, { key: "favourite_snack", value: "chai", by: "e", now: NOW, role: "employee", visibility: "public" }), /owner/);
  assert.equal(applySetFact(ok.document, { key: "favourite_snack", value: "chai", by: "o", now: NOW, role: "owner", visibility: "public" }).result.fact.visibility, "public");
  // Outsiders write nothing.
  assert.throws(() => applySetFact(doc, { key: "anything", value: "x", by: "c", now: NOW, role: "public" }), CompanyFactError);
  doc = ok.document;
});

test("facts store: company A never sees company B, and a legacy 'all' fact is staff-visible", async () => {
  const db = new InMemoryFirestore().asFirestore();
  await setCompanyFacts(db, factsTenantFor("acme"), [{ key: "company_name", value: "Acme" }, { key: "margin", value: "40 percent", visibility: "owner" }], { by: "o", role: "owner" });
  await setCompanyFacts(db, factsTenantFor("globex"), [{ key: "company_name", value: "Globex" }], { by: "g", role: "owner" });

  assert.equal(await loadCompanyFactsBlock(db, "acme", "employee"), "- company_name: Acme");
  assert.equal(await loadCompanyFactsBlock(db, "globex", "owner"), "- company_name: Globex");
  assert.equal(await loadCompanyFactsBlock(db, "acme", "public"), "", "nothing is public until the owner says so");
  assert.equal((await loadCompanyFactsBlock(db, "acme", "owner")).includes("margin"), true);

  // Records saved before roles existed.
  await db.collection("company_facts").doc("old").set({
    tenant_id: "old", user_id: "old", receipts: [],
    facts: { company_name: { key: "company_name", value: "Old Co", version: 1, updated_at: NOW, updated_by: "x", source: null, sensitive: true, visibility: "all", history: [] } },
  });
  assert.equal(await loadCompanyFactsBlock(db, "old", "employee"), "- company_name: Old Co");
});

function chunk(id: string, fields: Partial<KnowledgeChunk>): KnowledgeChunk {
  return { id, documentId: `doc-${id}`, userId: "x", projectId: null, text: `text ${id} refund policy`, embedding: [1, 0], chunkIndex: 0, ...fields };
}

test("knowledge: who can see which chunk", () => {
  const sam = employee("acme", "u-sam");
  assert.equal(chunkIsVisible(chunk("1", { userId: "u-boss", tenantId: "acme", visibility: "staff" }), sam), true);
  assert.equal(chunkIsVisible(chunk("2", { userId: "u-boss", tenantId: "acme", visibility: "owner" }), sam), false, "owner-only");
  assert.equal(chunkIsVisible(chunk("3", { userId: "u-boss", tenantId: "globex", visibility: "public" }), sam), false, "another company");
  assert.equal(chunkIsVisible(chunk("4", { userId: "u-sam" }), sam), true, "my own personal chunk");
  assert.equal(chunkIsVisible(chunk("5", { userId: "u-boss" }), sam), false, "a colleague's personal chunk");
  assert.equal(chunkIsVisible(chunk("6", { userId: "u-boss" }), soloTenant("u-sam")), false);
  assert.equal(chunkIsVisible(chunk("7", { userId: "u-boss", tenantId: "acme", visibility: "public" }), publicTenant("acme")), true);
  assert.equal(chunkIsVisible(chunk("8", { userId: "u-boss", tenantId: "acme", visibility: "staff" }), publicTenant("acme")), false);
  assert.equal(chunkIsVisible(chunk("9", { userId: "", }), publicTenant("acme")), false, "outsiders never get personal data");
});

test("knowledge retrieval is scoped end to end", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const rows: KnowledgeChunk[] = [
    chunk("a-staff", { userId: "u-boss", tenantId: "acme", visibility: "staff" }),
    chunk("a-owner", { userId: "u-boss", tenantId: "acme", visibility: "owner" }),
    chunk("a-public", { userId: "u-boss", tenantId: "acme", visibility: "public" }),
    chunk("g-staff", { userId: "u-g", tenantId: "globex", visibility: "staff" }),
    chunk("sam-private", { userId: "u-sam" }),
    chunk("boss-private", { userId: "u-boss" }),
    chunk("legacy-solo", { userId: "solo-1" }),
  ];
  for (const row of rows) await db.collection("knowledge_chunks").doc(row.id).set(row);
  const ask = async (tenant: TenantContext) =>
    (await retrieveKnowledge({ userId: tenant.userId, query: "refund", limit: 5, tenant, db, embed: async () => [1, 0] })).map((r) => r.chunk.id).sort();

  assert.deepEqual(await ask(owner("acme", "u-boss")), ["a-owner", "a-public", "a-staff", "boss-private"]);
  assert.deepEqual(await ask(employee("acme", "u-sam")), ["a-public", "a-staff", "sam-private"]);
  assert.deepEqual(await ask(publicTenant("acme")), ["a-public"]);
  assert.deepEqual(await ask(owner("globex", "u-g")), ["g-staff"]);
  assert.deepEqual(await ask(soloTenant("solo-1")), ["legacy-solo"]);
  assert.deepEqual(await ask(soloTenant("someone-else")), []);
});

test("ingestion: company knowledge is written at a visibility the writer may use", () => {
  assert.deepEqual(tenantFieldsFor({}), {}, "personal knowledge is unchanged");
  assert.deepEqual(tenantFieldsFor({ tenant: soloTenant("u") }), {});
  assert.deepEqual(tenantFieldsFor({ tenant: employee("acme", "u-sam") }), { tenantId: "acme", visibility: "staff" });
  assert.deepEqual(tenantFieldsFor({ tenant: owner("acme"), visibility: "owner" }), { tenantId: "acme", visibility: "owner" });
  assert.throws(() => tenantFieldsFor({ tenant: employee("acme", "u-sam"), visibility: "owner" }), /owner/);
  assert.throws(() => tenantFieldsFor({ tenant: publicTenant("acme") }), /owner/);
});

test("api key tenant: no audience is personal only; public never widens beyond public data", async () => {
  const { resolveApiKeyTenant } = await import("./api-key-tenant");
  const member = { id: "acme_sam", status: "active", role: "employee", businessId: "acme", uid: "sam-uid" } as unknown as MemberRecord;
  const deps = {
    getClaims: async () => ({ email: "sam@acme.test", claims: { businessId: "acme", role: "employee", memberId: "acme_sam" } }),
    lookup: async () => ({ getMember: async () => member, getBusiness: async () => business() }),
  };
  assert.deepEqual(await resolveApiKeyTenant("sam-uid", null, deps), soloTenant("sam-uid"));
  const team = await resolveApiKeyTenant("sam-uid", "team", deps);
  assert.equal(team.role, "employee");
  assert.equal(team.tenantId, "acme");
  const outsider = await resolveApiKeyTenant("sam-uid", "public", deps);
  assert.equal(outsider.role, "public");
  assert.equal(outsider.tenantId, "acme");
});

test("api key tenant: a failed lookup or a suspended business falls back to personal knowledge", async () => {
  const { resolveApiKeyTenant } = await import("./api-key-tenant");
  const broken = { getClaims: async () => { throw new Error("down"); }, lookup: async () => ({ getMember: async () => null, getBusiness: async () => null }) };
  assert.deepEqual(await resolveApiKeyTenant("u1", "public", broken), soloTenant("u1"));
  const noBusiness = { getClaims: async () => ({ email: null, claims: null }), lookup: async () => ({ getMember: async () => null, getBusiness: async () => null }) };
  assert.deepEqual(await resolveApiKeyTenant("u1", "team", noBusiness), soloTenant("u1"));
});
