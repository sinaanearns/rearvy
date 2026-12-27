import assert from "node:assert/strict";
import test from "node:test";

import { retrieveKnowledge } from "@/lib/knowledge/retriever";
import { deleteKnowledgeDocument } from "@/lib/knowledge/lifecycle";
import { publicTenant, type TenantContext } from "@/lib/tenancy/context";
import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import { PlaybookError, listPlaybooks, renderPlaybook, savePlaybook } from "./playbooks";

const owner: TenantContext = { kind: "business", tenantId: "acme", userId: "u-boss", role: "owner" };
const sam: TenantContext = { kind: "business", tenantId: "acme", userId: "u-sam", role: "employee" };
const TOPICS = ["refund", "lead", "invoice"];
const embed = async (text: string) => TOPICS.map((topic) => (text.toLowerCase().includes(topic) ? 1 : 0.01));
const refund = {
  title: "Handling a refund request",
  whenToUse: "A client asks for a refund",
  steps: ["Check the order", "Offer a replacement first", "Refund only within 30 days"],
  never: ["Promise a refund before checking"],
  askAPersonWhen: "The order is over 500",
};

test("a playbook renders as ordered, readable steps and rejects empty ones", () => {
  const text = renderPlaybook(refund, "Boss");
  assert.match(text, /^Playbook: Handling a refund request\nUse when: A client asks for a refund\nSteps:\n1\. Check the order\n2\. Offer a replacement first\n3\. Refund only within 30 days/);
  assert.match(text, /Never:\n- Promise a refund/);
  assert.match(text, /Ask a person when: The order is over 500/);
  assert.throws(() => renderPlaybook({ ...refund, steps: [] }, "Boss"), PlaybookError);
  assert.throws(() => renderPlaybook({ ...refund, title: " " }, "Boss"), PlaybookError);
});

test("a taught playbook is found by workers in the same situation, and only by people who may see it", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const saved = await savePlaybook(db, owner, refund, { taughtBy: "Boss", embed });
  assert.equal(saved.steps, 3);

  const found = await retrieveKnowledge({ userId: "u-sam", query: "client wants a refund", limit: 5, tenant: sam, db, embed });
  assert.ok(found.some((match) => match.chunk.text.includes("Offer a replacement first")), "an employee finds it");
  const outsider = await retrieveKnowledge({ userId: "", query: "client wants a refund", limit: 5, tenant: publicTenant("acme"), db, embed });
  assert.deepEqual(outsider, [], "a client never sees internal procedure");

  assert.deepEqual((await listPlaybooks(db, sam)).map((playbook) => playbook.title), ["Handling a refund request"]);
});

test("an employee cannot teach an owner-only playbook, an outsider cannot teach at all, and delete removes it", async () => {
  const db = new InMemoryFirestore().asFirestore();
  await assert.rejects(() => savePlaybook(db, sam, { ...refund, visibility: "owner" }, { taughtBy: "Sam", embed }), /can not add knowledge|owner/i);
  await assert.rejects(() => savePlaybook(db, publicTenant("acme"), refund, { taughtBy: "x", embed }), PlaybookError);

  const { id } = await savePlaybook(db, owner, { ...refund, visibility: "owner" }, { taughtBy: "Boss", embed });
  assert.deepEqual(await listPlaybooks(db, sam), [], "owner-only stays hidden from employees");
  await deleteKnowledgeDocument(db, owner, id);
  assert.deepEqual(await listPlaybooks(db, owner), []);
});
