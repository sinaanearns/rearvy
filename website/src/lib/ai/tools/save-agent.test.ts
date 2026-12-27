import assert from "node:assert/strict";
import test from "node:test";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "../../work/agent/in-memory-firestore";
import { COWORKER_LIMIT } from "../../work/coworkers/coworker-model";
import { createCoworker } from "../../work/coworkers/coworker-store";
import type { ToolContext } from "../types";
import { saveChatAsAgent } from "./save-agent.ts";

const ROLE = "Draft a reply to each inbound quote request using current pricing, keep it under 120 words, and ask the owner before sending anything.";
const OPTIONS = { toolCallId: "t", messages: [] };

function setup() {
  const fake = new InMemoryFirestore();
  const ctx = { userId: "owner", adminDb: fake.asFirestore() } as unknown as ToolContext;
  return { fake, ctx, tool: saveChatAsAgent(ctx) };
}

test("saving an agent always waits for the owner's approval card", () => {
  const { tool } = setup();
  assert.equal(tool.needsApproval, true);
});

test("the input is validated before anything can be created", () => {
  const { tool } = setup();
  const schema = tool.inputSchema as { safeParse: (value: unknown) => { success: boolean } };
  const base = { name: "Quote responder", role: ROLE, requestedAction: "Add 'Quote responder' to your roster." };
  assert.equal(schema.safeParse(base).success, true);
  assert.equal(schema.safeParse({ ...base, role: "too short" }).success, false);
  assert.equal(schema.safeParse({ ...base, abilityIds: ["not-an-ability"] }).success, false);
  assert.equal(schema.safeParse({ ...base, name: "" }).success, false);
});

test("an approved save puts the worker on the owner's roster only", async () => {
  const { fake, tool } = setup();
  const result = (await tool.execute!(
    { name: "Quote responder", title: "Sales assistant", role: ROLE, requestedAction: "Add 'Quote responder' to your roster." },
    OPTIONS
  )) as { saved: boolean; id: string };
  assert.equal(result.saved, true);
  const stored = Object.values(fake.all(COLLECTIONS.WORK_COWORKERS)) as Record<string, unknown>[];
  const created = stored.find(doc => doc.name === "Quote responder");
  assert.ok(created);
  assert.equal(created.user_id, "owner");
  assert.equal(created.role, ROLE);
  assert.equal(created.ability_ids, null);
});

// The default worker holds one of the slots, so limit - 1 more fills the roster.
test("a full roster is reported to the owner instead of throwing", async () => {
  const { ctx, tool } = setup();
  for (let index = 0; index < COWORKER_LIMIT - 1; index += 1) {
    await createCoworker(ctx.adminDb, "owner", { name: `Worker ${index}` });
  }
  const result = (await tool.execute!(
    { name: "One too many", role: ROLE, requestedAction: "Add 'One too many' to your roster." },
    OPTIONS
  )) as { saved: boolean; error?: string };
  assert.equal(result.saved, false);
  assert.match(result.error ?? "", /roster|at most/i);
});
