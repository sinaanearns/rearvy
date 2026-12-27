import assert from "node:assert/strict";
import test from "node:test";

import { buildSystemPrompt, type LoadedSystemPromptContext } from "@/lib/ai/system-prompt";
import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import { forgetCompanyFactTool, listCompanyFactsTool, setCompanyFactTool, undoCompanyFactTool } from "./company-facts";

type Exec = (input: unknown, options: unknown) => Promise<Record<string, unknown>>;
const run = (t: unknown, input: unknown) => (t as { execute: Exec }).execute(input, {});

function setup() {
  const db = new InMemoryFirestore().asFirestore();
  const ctx = { userId: "owner-1", adminDb: db, chatId: "chat-1" } as never;
  return { ctx };
}

test("tools: save, correct, list, undo and forget a fact by talking", async () => {
  const { ctx } = setup();
  const created = await run(setCompanyFactTool(ctx), { facts: [{ key: "company_name", value: "GYT" }, { key: "main_product", value: "handmade candles" }] });
  assert.equal((created.saved as Array<{ created: boolean }>).length, 2);
  assert.equal((created.saved as Array<{ created: boolean }>)[0].created, true);

  const corrected = await run(setCompanyFactTool(ctx), { facts: [{ key: "Company Name", value: "UYI" }] });
  const first = (corrected.saved as Array<{ previousValue: string; changed: boolean }>)[0];
  assert.equal(first.previousValue, "GYT");
  assert.equal(first.changed, true);
  // The model is told to say exactly what changed for a name.
  assert.match(String(corrected.instruction), /"GYT" to "UYI"/);

  const listed = (await run(listCompanyFactsTool(ctx), {})) as { count: number; facts: Array<{ key: string; value: string; canUndo: boolean }> };
  assert.equal(listed.count, 2);
  const name = listed.facts.find((fact) => fact.key === "company_name");
  assert.deepEqual({ value: name?.value, canUndo: name?.canUndo }, { value: "UYI", canUndo: true });

  const undone = await run(undoCompanyFactTool(ctx), { key: "company_name" });
  assert.equal(undone.value, "GYT");

  const forgotten = await run(forgetCompanyFactTool(ctx), { key: "company_name" });
  assert.equal(forgotten.removed, true);
  assert.equal((await run(listCompanyFactsTool(ctx), {})).count, 1, "the other fact is untouched");
  assert.equal((await run(forgetCompanyFactTool(ctx), { key: "company_name" })).removed, false);
});

test("tools: bad input comes back as a readable error, not a crash", async () => {
  const { ctx } = setup();
  const secret = await run(setCompanyFactTool(ctx), { facts: [{ key: "wifi", value: "token sk-live-abcdefghijklmnopqrstuvwx" }] });
  assert.equal(secret.ok, false);
  const missing = await run(undoCompanyFactTool(ctx), { key: "nothing_here" });
  assert.equal(missing.ok, false);
});

test("the prompt puts the current facts above memories and says they win", () => {
  const context: LoadedSystemPromptContext = {
    integrations: [],
    websites: [],
    memories: [{ content: "Company is GYT", memory_type: "context", importance: 5, is_active: true }] as never,
    companyFacts: "- company_name: UYI",
    project: null,
    projectTemplateAddon: null,
  };
  for (const responseMode of ["deep", "compact"] as const) {
    const prompt = buildSystemPrompt({ context, responseMode });
    const facts = prompt.indexOf("COMPANY FACTS");
    assert.ok(facts >= 0, responseMode);
    assert.ok(prompt.includes("- company_name: UYI"), responseMode);
    assert.ok(facts < prompt.indexOf("KEY MEMORIES"), `${responseMode}: facts come before older memories`);
    assert.match(prompt, /override any older note/);
  }
  const without = buildSystemPrompt({ context: { ...context, companyFacts: "" }, responseMode: "deep" });
  assert.equal(without.includes("COMPANY FACTS"), false, "no block when there are no facts");
});
