import assert from "node:assert/strict";
import test from "node:test";

import { decideBusinessAccess } from "./access";
import { hashInviteToken } from "./invite-token";
import { createFakeAuth, createMemoryStore } from "./memory-store.test-support";
import { BusinessAccountsError, createBusinessAccounts, type BusinessRecord, type MemberRecord } from "./service";

async function setupTeam() {
  const memory = createMemoryStore();
  const fake = createFakeAuth();
  const events: string[] = [];
  const accounts = createBusinessAccounts({
    store: memory.store,
    auth: fake.auth,
    audit: async (event) => {
      events.push(event.action);
    },
    emailDomain: "members.example.test",
  });
  await accounts.createBusiness({ id: "acme", name: "Acme", platformCeilingUsdMonthly: 100 });
  const owner = await accounts.issueOwnerInvite("acme");
  await accounts.acceptInvite({ token: owner.token, password: "a-long-password" });
  return { ...memory, ...fake, accounts, events };
}

test("an owner invites an employee, who chooses their own name", async () => {
  const { accounts, users, members, invites } = await setupTeam();
  const { token, invite } = await accounts.issueEmployeeInvite("acme");
  assert.equal(invite.role, "employee");
  assert.equal(invites.get(hashInviteToken(token))?.role, "employee");

  const result = await accounts.acceptInvite({ token, employeeName: "Sam", password: "another-long-password" });
  assert.equal(result.loginName, "acme-sam");
  assert.equal(result.role, "employee");
  assert.equal(members.get("acme__sam")?.role, "employee");
  assert.deepEqual([...users.values()].at(-1)?.claims, { businessId: "acme", role: "employee" });
});

test("an employee name already used in the business is refused and the invite survives", async () => {
  const { accounts, invites } = await setupTeam();
  const first = await accounts.issueEmployeeInvite("acme");
  await accounts.acceptInvite({ token: first.token, employeeName: "dana", password: "another-long-password" });
  const { token, invite } = await accounts.issueEmployeeInvite("acme");
  await assert.rejects(
    accounts.acceptInvite({ token, employeeName: "dana", password: "another-long-password" }),
    (error: unknown) => error instanceof BusinessAccountsError && error.status === 409
  );
  assert.equal(invites.get(invite.id)?.status, "pending");
});

test("several employee invites can be pending at once, and an owner can revoke one", async () => {
  const { accounts, invites } = await setupTeam();
  const a = await accounts.issueEmployeeInvite("acme");
  const b = await accounts.issueEmployeeInvite("acme");
  assert.equal(invites.get(a.invite.id)?.status, "pending");
  assert.equal(invites.get(b.invite.id)?.status, "pending");

  await accounts.revokeInvite("acme", a.invite.id);
  assert.equal(invites.get(a.invite.id)?.status, "revoked");
  await assert.rejects(accounts.revokeInvite("acme", a.invite.id), /Only pending/);
  await assert.rejects(
    accounts.acceptInvite({ token: a.token, employeeName: "sam", password: "another-long-password" }),
    /invalid or has expired/
  );
});

test("an owner cannot revoke another business's invite", async () => {
  const { accounts } = await setupTeam();
  await accounts.createBusiness({ id: "other", name: "Other", platformCeilingUsdMonthly: 0 });
  const foreign = await accounts.issueEmployeeInvite("other");
  await assert.rejects(accounts.revokeInvite("acme", foreign.invite.id), /Invite not found/);
  await assert.rejects(accounts.revokeInvite("acme", "nonexistent"), /Invite not found/);
});

test("disabling an employee blocks sign-in, ends their sessions, and can be undone", async () => {
  const { accounts, users, members, events } = await setupTeam();
  const { token } = await accounts.issueEmployeeInvite("acme");
  await accounts.acceptInvite({ token, employeeName: "sam", password: "another-long-password" });
  const uid = members.get("acme__sam")?.uid ?? "";

  const disabled = await accounts.setMemberDisabled({
    businessId: "acme",
    memberId: "acme__sam",
    disabled: true,
    actorMemberId: "acme__owner",
  });
  assert.equal(disabled.status, "disabled");
  assert.equal(users.get(uid)?.disabled, true);
  assert.equal(users.get(uid)?.revoked, 1);

  const enabled = await accounts.setMemberDisabled({
    businessId: "acme",
    memberId: "acme__sam",
    disabled: false,
    actorMemberId: "acme__owner",
  });
  assert.equal(enabled.status, "active");
  assert.equal(users.get(uid)?.disabled, false);
  assert.deepEqual(events.slice(-2), ["member.disable", "member.enable"]);
});

test("the owner cannot be disabled, nobody disables themselves, and members stay inside their business", async () => {
  const { accounts } = await setupTeam();
  const { token } = await accounts.issueEmployeeInvite("acme");
  await accounts.acceptInvite({ token, employeeName: "sam", password: "another-long-password" });
  await accounts.createBusiness({ id: "other", name: "Other", platformCeilingUsdMonthly: 0 });

  await assert.rejects(
    accounts.setMemberDisabled({ businessId: "acme", memberId: "acme__owner", disabled: true, actorMemberId: "acme__sam" }),
    /owner cannot be disabled/
  );
  await assert.rejects(
    accounts.setMemberDisabled({ businessId: "acme", memberId: "acme__sam", disabled: true, actorMemberId: "acme__sam" }),
    /cannot disable yourself/
  );
  await assert.rejects(
    accounts.setMemberDisabled({ businessId: "other", memberId: "acme__sam", disabled: true, actorMemberId: "other__x" }),
    /Member not found/
  );
});

test("the team list shows only this business", async () => {
  const { accounts } = await setupTeam();
  await accounts.issueEmployeeInvite("acme");
  await accounts.createBusiness({ id: "other", name: "Other", platformCeilingUsdMonthly: 0 });
  const mine = await accounts.listTeam("acme");
  assert.deepEqual(mine.members.map((member) => member.id), ["acme__owner"]);
  assert.ok(mine.invites.every((invite) => invite.businessId === "acme"));
  assert.equal((await accounts.listTeam("other")).members.length, 0);
});

const member: MemberRecord = {
  id: "acme__sam",
  businessId: "acme",
  employeeName: "sam",
  uid: "u1",
  role: "employee",
  status: "active",
  createdAt: "2026-10-13T00:00:00Z",
};
const business: BusinessRecord = {
  id: "acme",
  name: "Acme",
  status: "active",
  platformCeilingUsdMonthly: 0,
  createdAt: "2026-10-13T00:00:00Z",
  updatedAt: "2026-10-13T00:00:00Z",
};
const claims = { businessId: "acme", role: "employee" };

test("access is granted only when claims, member and business all agree", () => {
  assert.deepEqual(decideBusinessAccess({ claims, uid: "u1", member, business }), {
    ok: true,
    role: "employee",
    businessId: "acme",
  });
  const denied = { ok: false, status: 403 };
  assert.deepEqual(decideBusinessAccess({ claims: null, uid: "u1", member, business }), denied);
  assert.deepEqual(decideBusinessAccess({ claims: {}, uid: "u1", member, business }), denied);
  assert.deepEqual(decideBusinessAccess({ claims: { businessId: "acme", role: "admin" }, uid: "u1", member, business }), denied);
  assert.deepEqual(decideBusinessAccess({ claims, uid: "someone-else", member, business }), denied);
  assert.deepEqual(decideBusinessAccess({ claims: { businessId: "other", role: "employee" }, uid: "u1", member, business }), denied);
  assert.deepEqual(decideBusinessAccess({ claims, uid: "u1", member: null, business }), denied);
  assert.deepEqual(decideBusinessAccess({ claims, uid: "u1", member, business: null }), denied);
});

test("a disabled member, a suspended business, or the wrong role is refused", () => {
  const denied = { ok: false, status: 403 };
  assert.deepEqual(decideBusinessAccess({ claims, uid: "u1", member: { ...member, status: "disabled" }, business }), denied);
  assert.deepEqual(decideBusinessAccess({ claims, uid: "u1", member, business: { ...business, status: "suspended" } }), denied);
  assert.deepEqual(decideBusinessAccess({ claims, uid: "u1", member, business, requiredRole: "owner" }), denied);
  // A stale token claiming owner cannot outrank the stored role.
  assert.deepEqual(
    decideBusinessAccess({ claims: { businessId: "acme", role: "owner" }, uid: "u1", member, business, requiredRole: "owner" }),
    denied
  );
});

test("the owner sets caps, and the platform ceiling is enforced on the server", async () => {
  const { accounts, businesses, events } = await setupTeam(); // ceiling is $100
  const saved = await accounts.setBusinessCaps("acme", { monthlyUsd: 60, resources: { phone_minutes: 300 } });
  assert.deepEqual(saved, { monthlyUsd: 60, resources: { phone_minutes: 300 } });
  assert.deepEqual(businesses.get("acme")?.caps, saved);
  assert.equal(events.at(-1), "caps.set");

  await assert.rejects(accounts.setBusinessCaps("acme", { monthlyUsd: 101 }), /platform ceiling/);
  await assert.rejects(accounts.setBusinessCaps("acme", { monthlyUsd: -5 }), BusinessAccountsError);
  await assert.rejects(accounts.setBusinessCaps("missing", { monthlyUsd: 5 }), /not found/);
  assert.equal(businesses.get("acme")?.caps?.monthlyUsd, 60, "a refused save changes nothing");
});

test("the platform admin enables phone countries per business, and only countries with built-in rules", async () => {
  const { accounts, businesses, events } = await setupTeam();
  assert.equal(businesses.get("acme")?.phoneCountries, undefined, "nothing is enabled by default");

  assert.deepEqual(await accounts.setPhoneCountries("acme", ["in", "US", "IN"]), ["IN", "US"]);
  assert.deepEqual(businesses.get("acme")?.phoneCountries, ["IN", "US"]);
  assert.equal(events.at(-1), "phone.countries");

  await assert.rejects(accounts.setPhoneCountries("acme", ["FR"]), /not supported for: FR/);
  await assert.rejects(accounts.setPhoneCountries("acme", "IN"), /must be a list/);
  await assert.rejects(accounts.setPhoneCountries("missing", ["IN"]), /not found/);
  assert.deepEqual(await accounts.setPhoneCountries("acme", []), [], "an empty list turns calling off again");
  assert.deepEqual(businesses.get("acme")?.phoneCountries, []);
});

test("every audit event names its business, so a business's trail can be read back", async () => {
  const memory = createMemoryStore();
  const fake = createFakeAuth();
  const logged: Array<{ action: string; metadata?: Record<string, unknown> }> = [];
  const accounts = createBusinessAccounts({
    store: memory.store,
    auth: fake.auth,
    audit: async (event) => void logged.push(event),
    emailDomain: "members.example.test",
  });
  await accounts.createBusiness({ id: "acme", name: "Acme", platformCeilingUsdMonthly: 100 });
  const owner = await accounts.issueOwnerInvite("acme");
  await accounts.acceptInvite({ token: owner.token, password: "a-long-password" });
  const invite = await accounts.issueEmployeeInvite("acme");
  await accounts.acceptInvite({ token: invite.token, employeeName: "sam", password: "a-long-password" });
  await accounts.setBusinessCaps("acme", { monthlyUsd: 10 });
  await accounts.setCapturePolicy("acme", { enabled: true });
  await accounts.acknowledgeCaptureNotice("acme", "acme__sam");
  await accounts.setCapturePause("acme", "acme__sam", 30);
  await accounts.setPhoneCountries("acme", ["IN"]);
  await accounts.setMemberDisabled({ businessId: "acme", memberId: "acme__sam", disabled: true, actorMemberId: "acme__owner" });

  assert.ok(logged.length >= 10);
  for (const event of logged) assert.equal(event.metadata?.businessId, "acme", `${event.action} must carry its business`);
});

test("phone numbers are saved in international form, by the owner for anyone and by an employee for themself only", async () => {
  const { accounts, members } = await setupTeam();
  const invite = await accounts.issueEmployeeInvite("acme");
  await accounts.acceptInvite({ token: invite.token, employeeName: "sam", password: "another-long-password" });
  const owner = [...members.values()].find((member) => member.role === "owner")!;

  const saved = await accounts.setMemberPhone({ businessId: "acme", memberId: "acme__sam", phone: " +91 (76195) 66686 ", actorMemberId: owner.id });
  assert.equal(saved.phone, "+917619566686");
  assert.equal(members.get("acme__sam")?.phone, "+917619566686");

  const own = await accounts.setMemberPhone({ businessId: "acme", memberId: "acme__sam", phone: "0044 20 7946 0958", actorMemberId: "acme__sam" });
  assert.equal(own.phone, "+442079460958");

  await assert.rejects(
    accounts.setMemberPhone({ businessId: "acme", memberId: owner.id, phone: "+14155550100", actorMemberId: "acme__sam" }),
    (error: unknown) => error instanceof BusinessAccountsError && error.status === 403
  );
  await assert.rejects(
    accounts.setMemberPhone({ businessId: "acme", memberId: "acme__sam", phone: "9876543210", actorMemberId: owner.id }),
    (error: unknown) => error instanceof BusinessAccountsError && /country code/.test(error.message)
  );

  const cleared = await accounts.setMemberPhone({ businessId: "acme", memberId: "acme__sam", phone: "  ", actorMemberId: owner.id });
  assert.equal(cleared.phone, undefined);
  assert.equal(members.get("acme__sam")?.phone, undefined);
});
