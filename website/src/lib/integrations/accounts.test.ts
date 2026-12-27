import assert from "node:assert/strict";
import test from "node:test";
import { chooseAccount, orderAccounts } from "./accounts.ts";

const account = (id: string, name: string, isDefault: boolean, createdAtMs: number) => ({
  id,
  name,
  accountId: `${id}-acct`,
  isDefault,
  createdAtMs,
});

const personal = account("gmail_u", "me@gmail.com", false, 1);
const work = account("gmail_u_ab12", "me@acme.com", true, 2);

test("the default account comes first; without one, the oldest does", () => {
  assert.deepEqual(orderAccounts([personal, work]).map((a) => a.id), ["gmail_u_ab12", "gmail_u"]);
  const legacy = { ...work, isDefault: false };
  assert.deepEqual(orderAccounts([legacy, personal]).map((a) => a.id), ["gmail_u", "gmail_u_ab12"]);
});

test("a named account wins over the default, exact before partial", () => {
  assert.equal(chooseAccount([personal, work])?.id, "gmail_u_ab12");
  assert.equal(chooseAccount([personal, work], { accountHint: "me@gmail.com" })?.id, "gmail_u");
  assert.equal(chooseAccount([personal, work], { accountHint: "ACME" })?.id, "gmail_u_ab12");
  assert.equal(chooseAccount([personal, work], { accountHint: "nobody" })?.id, "gmail_u_ab12", "unknown hint: default");
});

test("an exact integration id must exist; it never falls back to another account", () => {
  assert.equal(chooseAccount([personal, work], { integrationId: "gmail_u" })?.id, "gmail_u");
  assert.equal(chooseAccount([personal, work], { integrationId: "someone-else" }), null);
  assert.equal(chooseAccount([]), null);
});
