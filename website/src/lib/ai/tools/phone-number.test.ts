import assert from "node:assert/strict";
import test from "node:test";

import { setPhoneNumberTool } from "./phone-number";
import type { ToolContext } from "../types";

function soloContext(writes: Array<{ id: string; data: unknown }>, extra: Partial<ToolContext> = {}) {
  const adminDb = {
    collection: () => ({
      doc: (id: string) => ({
        set: async (data: unknown) => {
          writes.push({ id, data });
        },
      }),
    }),
  };
  return { userId: "user-1", adminDb, ...extra } as unknown as ToolContext;
}

type Runner = { execute: (input: { phone: string; person?: string }, options: unknown) => Promise<Record<string, unknown>>; needsApproval: (input: unknown) => Promise<boolean> };
const asRunner = (value: unknown) => value as Runner;

test("a solo person's number is saved in international form on their own profile", async () => {
  const writes: Array<{ id: string; data: unknown }> = [];
  const result = await asRunner(setPhoneNumberTool(soloContext(writes))).execute({ phone: "+91 76195-66686" }, {});
  assert.deepEqual(result, { saved: true, person: "you", phone: "+917619566686", removed: false });
  assert.deepEqual(writes, [{ id: "user-1", data: { phone: "+917619566686" } }]);
});

test("an empty number removes it, and a number without a country code is refused", async () => {
  const writes: Array<{ id: string; data: unknown }> = [];
  const tool = asRunner(setPhoneNumberTool(soloContext(writes)));
  assert.deepEqual(await tool.execute({ phone: "  " }, {}), { saved: true, person: "you", phone: null, removed: true });
  assert.deepEqual(writes.at(-1)?.data, { phone: null });
  const refused = await tool.execute({ phone: "98765 43210" }, {});
  assert.equal(refused.saved, false);
  assert.match(String(refused.error), /country code/);
});

test("a solo person cannot set someone else's number", async () => {
  const writes: Array<{ id: string; data: unknown }> = [];
  const result = await asRunner(setPhoneNumberTool(soloContext(writes))).execute({ phone: "+14155550100", person: "sam" }, {});
  assert.equal(result.saved, false);
  assert.equal(writes.length, 0);
});

test("chat asks for approval before saving, an autonomous mission does not", async () => {
  assert.equal(await asRunner(setPhoneNumberTool(soloContext([]))).needsApproval({}), true);
  assert.equal(await asRunner(setPhoneNumberTool(soloContext([], { missionId: "m1" }))).needsApproval({}), false);
});
