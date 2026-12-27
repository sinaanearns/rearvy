import assert from "node:assert/strict";
import test from "node:test";

import { planBusinessSetupTool } from "@/lib/ai/tools/business-blueprint";
import { listCompanyFactsTool, setCompanyFactTool } from "@/lib/ai/tools/company-facts";
import { loadCompanyFactsBlock, factsTenantFor } from "@/lib/company-facts/store";
import { retrieveKnowledge } from "@/lib/knowledge/retriever";
import { savePlaybook } from "@/lib/playbooks/playbooks";
import { publicTenant, type TenantContext } from "@/lib/tenancy/context";
import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import { buildBlueprint } from "./blueprint";

type Exec = (input: unknown, options: unknown) => Promise<Record<string, unknown>>;
const run = (t: unknown, input: unknown) => (t as { execute: Exec }).execute(input, {});

/**
 * A new owner's first conversation, end to end through the real tools and stores (an in-memory database, no model):
 * describe the business, answer the questions once, see nothing asked twice, teach a procedure, and check what an
 * employee and a client can and cannot see.
 */
test("a bakery owner's first day: plan, answers saved once, a taught procedure, and who sees what", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const owner: TenantContext = { kind: "business", tenantId: "crumbs", userId: "u-owner", role: "owner" };
  const employee: TenantContext = { kind: "business", tenantId: "crumbs", userId: "u-emp", role: "employee" };
  const ctx = { userId: "u-owner", adminDb: db, chatId: "c1", tenant: owner } as never;

  const first = await run(planBusinessSetupTool(ctx), { description: "We run a small bakery and coffee shop in Leeds" });
  const plan = first.blueprint as ReturnType<typeof buildBlueprint>;
  assert.equal(plan.industry.id, "food");
  assert.ok(plan.missingFacts.length >= 8, "nothing is known yet, so everything is asked, in one go");
  assert.ok(plan.team.length >= 3 && plan.routines.some((routine) => routine.name === "Competitor watch"));

  // The model asks all questions in one message and saves the answers in one call.
  const saved = await run(setCompanyFactTool(ctx), {
    facts: [
      { key: "company_name", value: "Crumbs & Co" },
      { key: "main_product", value: "sourdough, pastries and coffee" },
      { key: "owner", value: "Maya Khan" },
      { key: "main_customer", value: "local office workers and families", visibility: "public" },
      { key: "opening_hours", value: "7am to 6pm every day", visibility: "public" },
      { key: "pricing", value: "loaves 4 to 6 pounds", visibility: "public" },
      { key: "supplier_margin", value: "we keep 62 percent on bread", visibility: "owner" },
    ],
  });
  assert.equal(saved.ok, true);

  const second = await run(planBusinessSetupTool(ctx), { description: "bakery" });
  const next = (second.blueprint as ReturnType<typeof buildBlueprint>).missingFacts.map((question) => question.key);
  for (const key of ["company_name", "main_product", "owner", "main_customer", "opening_hours", "pricing"]) {
    assert.equal(next.includes(key), false, `${key} is not asked again`);
  }
  assert.ok(next.includes("top_competitors"), "what is still unknown is still asked");

  // A correction replaces the name; the prompt block carries the new one.
  await run(setCompanyFactTool(ctx), { facts: [{ key: "company_name", value: "Crumbs Bakehouse" }] });
  const ownerBlock = await loadCompanyFactsBlock(db, factsTenantFor("crumbs"), "owner");
  assert.match(ownerBlock, /Crumbs Bakehouse/);
  assert.doesNotMatch(ownerBlock, /Crumbs & Co/);

  // Who sees which fact: the owner-only margin never reaches an employee or a client.
  const employeeBlock = await loadCompanyFactsBlock(db, factsTenantFor("crumbs"), "employee");
  const clientBlock = await loadCompanyFactsBlock(db, factsTenantFor("crumbs"), "public");
  assert.match(ownerBlock, /62 percent/);
  assert.doesNotMatch(employeeBlock, /62 percent/);
  assert.doesNotMatch(clientBlock, /62 percent/);
  assert.match(clientBlock, /7am to 6pm/, "opening hours are fine to tell a client");
  assert.doesNotMatch(clientBlock, /Maya Khan/, "the owner's name was left at staff level");
  assert.equal(((await run(listCompanyFactsTool(ctx), {})) as { count: number }).count, 7);

  // The boss teaches a procedure; an employee's worker finds it, a client never does.
  const topics = ["refund", "wedding", "allergy"];
  const embed = async (text: string) => topics.map((topic) => (text.toLowerCase().includes(topic) ? 1 : 0.01));
  await savePlaybook(db, owner, {
    title: "Wedding cake enquiries",
    whenToUse: "Someone asks about a wedding cake",
    steps: ["Ask the date and guest count", "Check the calendar for a free week", "Send the tasting-box offer"],
    never: ["Quote a price before the tasting"],
  }, { taughtBy: "Maya", embed });
  const forEmployee = await retrieveKnowledge({ userId: "u-emp", query: "wedding cake enquiry", limit: 5, tenant: employee, db, embed });
  assert.ok(forEmployee.some((match) => match.chunk.text.includes("tasting-box offer")));
  const forClient = await retrieveKnowledge({ userId: "", query: "wedding cake enquiry", limit: 5, tenant: publicTenant("crumbs"), db, embed });
  assert.deepEqual(forClient, []);
});

test("any kind of business gets a sensible plan, from a trade to software to a clinic", () => {
  const samples = [
    "I fix boilers and do electrical work around Manchester",
    "We are a B2B SaaS startup selling an API to banks",
    "A two-dentist clinic in Lahore",
    "I sell phone cases on Shopify and Amazon",
    "Boutique real estate agency in Dubai",
    "I run a tutoring academy for exam prep",
    "A hobby that does not fit anything here",
  ];
  for (const description of samples) {
    const plan = buildBlueprint({ description });
    assert.ok(plan.missingFacts.length >= 8, description);
    assert.ok(plan.team.length >= 3, description);
    assert.ok(plan.routines.length >= 3, description);
    assert.ok(plan.competitorWatch.angles.length > 0, description);
  }
});
