import assert from "node:assert/strict";
import test from "node:test";

import {
  BusinessIdentityError,
  formatLoginName,
  memberAuthEmail,
  normalizeBusinessId,
  normalizeEmployeeName,
  parseLoginName,
} from "./ids";
import { generateInviteToken, hashInviteToken, isWellFormedInviteToken, INVITE_TTL_MS } from "./invite-token";
import { createFakeAuth, createMemoryStore } from "./memory-store.test-support";
import { BusinessAccountsError, createBusinessAccounts } from "./service";

function setup(options: { failCreate?: boolean; now?: () => Date } = {}) {
  const memory = createMemoryStore();
  const fake = createFakeAuth({ failCreate: options.failCreate });
  const events: string[] = [];
  const accounts = createBusinessAccounts({
    store: memory.store,
    auth: fake.auth,
    audit: async (event) => {
      events.push(event.action);
    },
    now: options.now,
    emailDomain: "members.example.test",
  });
  return { ...memory, ...fake, events, accounts };
}

test("business IDs are lowercase, bounded, and cannot be reserved", () => {
  assert.equal(normalizeBusinessId("  Acme-Co "), "acme-co");
  for (const bad of ["ab", "-acme", "acme-", "ac--me", "has space", "under_score", "x".repeat(33), 42]) {
    assert.throws(() => normalizeBusinessId(bad), BusinessIdentityError, String(bad));
  }
  for (const reserved of ["rearvy", "admin", "support", "rearvy-team"]) {
    assert.throws(() => normalizeBusinessId(reserved), /reserved/, reserved);
  }
});

test("employee names forbid hyphens and spaces", () => {
  assert.equal(normalizeEmployeeName("Sara.K"), "sara.k");
  for (const bad of ["a", "sara-k", "sara k", ".sara", "sara.", "sa..ra", ""]) {
    assert.throws(() => normalizeEmployeeName(bad), BusinessIdentityError, bad);
  }
});

test("a login string splits on its last hyphen, even when the business has hyphens", () => {
  assert.deepEqual(parseLoginName("acme-co-sara"), { businessId: "acme-co", employeeName: "sara" });
  assert.deepEqual(parseLoginName("Acme-Sara"), { businessId: "acme", employeeName: "sara" });
  assert.equal(formatLoginName("acme-co", "Sara"), "acme-co-sara");
  for (const bad of ["", "sara", "acme-", "-sara", "rearvy-sara", "acme-sa ra", null, 7]) {
    assert.equal(parseLoginName(bad), null, String(bad));
  }
});

test("the hidden member email is derived from the login parts", () => {
  assert.equal(memberAuthEmail("acme-co", "sara", "members.example.test"), "sara@acme-co.members.example.test");
});

test("invite tokens are unguessable, validated, and stored only as hashes", () => {
  const first = generateInviteToken();
  assert.notEqual(first, generateInviteToken());
  assert.equal(isWellFormedInviteToken(first), true);
  assert.equal(isWellFormedInviteToken("short"), false);
  assert.equal(isWellFormedInviteToken(`${first}x`), false);
  assert.equal(hashInviteToken(first).length, 64);
  assert.notEqual(hashInviteToken(first), first);
});

test("the platform admin creates a business, and a duplicate ID is refused", async () => {
  const { accounts, businesses, events } = setup();
  const business = await accounts.createBusiness({ id: "Acme", name: "  Acme   Corp ", platformCeilingUsdMonthly: 250 });
  assert.equal(business.id, "acme");
  assert.equal(business.name, "Acme Corp");
  assert.equal(business.platformCeilingUsdMonthly, 250);
  assert.equal(businesses.size, 1);

  await assert.rejects(
    accounts.createBusiness({ id: "acme", name: "Other", platformCeilingUsdMonthly: 0 }),
    (error: unknown) => error instanceof BusinessAccountsError && error.status === 409
  );
  await assert.rejects(accounts.createBusiness({ id: "rearvy", name: "Fake", platformCeilingUsdMonthly: 0 }), /reserved/);
  await assert.rejects(accounts.createBusiness({ id: "okid", name: "Ok", platformCeilingUsdMonthly: -1 }), /ceiling/);
  assert.deepEqual(events, ["business.create"]);
});

test("an owner invite is stored hashed, expires in 72 hours, and replaces the previous one", async () => {
  const start = new Date("2026-10-13T09:00:00Z");
  const { accounts, invites } = setup({ now: () => start });
  await accounts.createBusiness({ id: "acme", name: "Acme", platformCeilingUsdMonthly: 100 });

  const first = await accounts.issueOwnerInvite("acme");
  assert.equal(invites.has(first.token), false, "the raw token must not be a document key");
  assert.equal(invites.has(hashInviteToken(first.token)), true);
  assert.equal(Date.parse(first.invite.expiresAt) - start.getTime(), INVITE_TTL_MS);

  const second = await accounts.issueOwnerInvite("acme");
  assert.equal(invites.get(first.invite.id)?.status, "revoked");
  assert.equal(invites.get(second.invite.id)?.status, "pending");

  await assert.rejects(accounts.issueOwnerInvite("missing"), /not found/);
});

test("accepting an invite creates the owner account with business claims, once", async () => {
  const { accounts, users, members, invites, events } = setup();
  await accounts.createBusiness({ id: "acme-co", name: "Acme", platformCeilingUsdMonthly: 100 });
  const { token, invite } = await accounts.issueOwnerInvite("acme-co");

  const result = await accounts.acceptInvite({ token, password: "a-long-password" });
  assert.deepEqual(result, { businessId: "acme-co", employeeName: "owner", role: "owner", loginName: "acme-co-owner" });

  const [uid, user] = [...users.entries()][0];
  assert.equal(user.email, "owner@acme-co.members.example.test");
  assert.deepEqual(user.claims, { businessId: "acme-co", role: "owner" });
  assert.equal(members.get("acme-co__owner")?.uid, uid);
  assert.equal(invites.get(invite.id)?.status, "consumed");
  assert.deepEqual(events, ["business.create", "invite.issue", "invite.accept"]);

  await assert.rejects(
    accounts.acceptInvite({ token, employeeName: "other", password: "a-long-password" }),
    /invalid or has expired/
  );
  assert.equal(users.size, 1);
});

test("expired, revoked, malformed and unknown tokens all fail with the same message", async () => {
  let now = new Date("2026-10-13T09:00:00Z");
  const { accounts } = setup({ now: () => now });
  await accounts.createBusiness({ id: "acme", name: "Acme", platformCeilingUsdMonthly: 0 });
  const old = await accounts.issueOwnerInvite("acme");
  await accounts.issueOwnerInvite("acme"); // revokes `old`

  const attempts = [old.token, "not-a-token", generateInviteToken(), 12];
  for (const token of attempts) {
    await assert.rejects(
      accounts.acceptInvite({ token, employeeName: "dana", password: "a-long-password" }),
      (error: unknown) => error instanceof BusinessAccountsError && error.message === "This invite is invalid or has expired."
    );
  }

  const live = await accounts.issueOwnerInvite("acme");
  now = new Date(now.getTime() + INVITE_TTL_MS + 1);
  await assert.rejects(
    accounts.acceptInvite({ token: live.token, employeeName: "dana", password: "a-long-password" }),
    /invalid or has expired/
  );
});

test("weak passwords and bad names are refused without burning the invite", async () => {
  const { accounts, invites } = setup();
  await accounts.createBusiness({ id: "acme", name: "Acme", platformCeilingUsdMonthly: 0 });
  const { token, invite } = await accounts.issueOwnerInvite("acme");

  await assert.rejects(accounts.acceptInvite({ token, password: "short" }), /Password must be/);
  assert.equal(invites.get(invite.id)?.status, "pending");

  const employee = await accounts.issueEmployeeInvite("acme");
  await assert.rejects(
    accounts.acceptInvite({ token: employee.token, employeeName: "da-na", password: "a-long-password" }),
    /no hyphens/
  );
  await assert.rejects(
    accounts.acceptInvite({ token: employee.token, employeeName: "owner", password: "a-long-password" }),
    /reserved/
  );
  assert.equal(invites.get(employee.invite.id)?.status, "pending");
});

test("an owner invite cannot pick a name: the owner always signs in as <business>-owner", async () => {
  const { accounts } = setup();
  await accounts.createBusiness({ id: "acme", name: "Acme", platformCeilingUsdMonthly: 0 });
  const { token } = await accounts.issueOwnerInvite("acme");

  const result = await accounts.acceptInvite({ token, employeeName: "boss", password: "a-long-password" });
  assert.equal(result.loginName, "acme-owner");
  assert.equal(result.employeeName, "owner");
});

test("an invite's kind is reported without revealing anything else", async () => {
  const { accounts } = setup();
  await accounts.createBusiness({ id: "acme", name: "Acme", platformCeilingUsdMonthly: 0 });
  const owner = await accounts.issueOwnerInvite("acme");
  assert.deepEqual(await accounts.inspectInvite(owner.token), { role: "owner" });
  const employee = await accounts.issueEmployeeInvite("acme");
  assert.deepEqual(await accounts.inspectInvite(employee.token), { role: "employee" });

  await assert.rejects(accounts.inspectInvite("not-a-token"), /invalid or has expired/);
  await assert.rejects(accounts.inspectInvite(generateInviteToken()), /invalid or has expired/);
});

test("when the sign-in account cannot be created the invite is restored", async () => {
  const { accounts, invites, members } = setup({ failCreate: true });
  await accounts.createBusiness({ id: "acme", name: "Acme", platformCeilingUsdMonthly: 0 });
  const { token, invite } = await accounts.issueOwnerInvite("acme");

  await assert.rejects(accounts.acceptInvite({ token, employeeName: "dana", password: "a-long-password" }), /auth unavailable/);
  assert.equal(invites.get(invite.id)?.status, "pending");
  assert.equal(members.size, 0);
});

test("a suspended business cannot be invited into", async () => {
  const { accounts, businesses } = setup();
  await accounts.createBusiness({ id: "acme", name: "Acme", platformCeilingUsdMonthly: 0 });
  const { token } = await accounts.issueOwnerInvite("acme");
  const business = businesses.get("acme");
  assert.ok(business);
  business.status = "suspended";

  await assert.rejects(accounts.acceptInvite({ token, employeeName: "dana", password: "a-long-password" }), /invalid or has expired/);
  await assert.rejects(accounts.issueOwnerInvite("acme"), /suspended/);
});
