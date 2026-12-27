import assert from "node:assert/strict";
import test from "node:test";

import { createAdoptExistingUser, memberNameFor, type ExistingUser } from "./adopt-existing";
import { decideBusinessAccess } from "./access";
import { createMemoryStore } from "./memory-store.test-support";

function setup(users: ExistingUser[], options: { failClaims?: boolean } = {}) {
  const { store } = createMemoryStore();
  const claimsSet: Array<{ uid: string; claims: Record<string, unknown> }> = [];
  const revoked: string[] = [];
  const events: string[] = [];
  const adopt = createAdoptExistingUser({
    store,
    auth: {
      getUser: async (uid) => users.find((user) => user.uid === uid) ?? null,
      setClaims: async (uid, claims) => {
        if (options.failClaims) throw new Error("auth down");
        claimsSet.push({ uid, claims });
        const user = users.find((candidate) => candidate.uid === uid);
        if (user) user.claims = claims;
      },
      revokeSessions: async (uid) => void revoked.push(uid),
    },
    audit: async (event) => void events.push(event.action),
    now: () => new Date("2026-10-13T12:00:00Z"),
  });
  return { adopt, store, claimsSet, revoked, events };
}

const dana = (): ExistingUser => ({ uid: "u1", email: "developer@example.com", displayName: "Dana K", claims: undefined });

test("an existing sign-in becomes the owner of a new business, keeping their login", async () => {
  const { adopt, store, claimsSet, revoked, events } = setup([dana()]);
  const { business, member } = await adopt({ uid: "u1", businessId: "acme-co", businessName: "Acme Corporation", platformCeilingUsdMonthly: "25" });

  assert.equal(business.platformCeilingUsdMonthly, 25);
  assert.equal(member.role, "owner");
  assert.equal(member.uid, "u1");
  assert.equal(member.id, "acme-co__dana.k");
  assert.deepEqual(await store.getMember(member.id), member);
  assert.deepEqual(claimsSet, [{ uid: "u1", claims: { businessId: "acme-co", role: "owner", memberId: "acme-co__dana.k" } }]);
  assert.deepEqual(revoked, ["u1"], "signed out so the new claims apply");
  assert.deepEqual(events, ["business.adopt"]);
});

test("the stored member decides access: the same uid is allowed, anyone else is not", async () => {
  const { adopt, store } = setup([dana()]);
  const { business, member } = await adopt({ uid: "u1", businessId: "acme-co", businessName: "Acme", platformCeilingUsdMonthly: 5 });
  const claims = { businessId: "acme-co", role: "owner", memberId: member.id };
  const stored = await store.getMember(member.id);
  assert.equal(decideBusinessAccess({ claims, uid: "u1", member: stored, business }).ok, true);
  assert.equal(decideBusinessAccess({ claims, uid: "someone-else", member: stored, business }).ok, false, "a copied claim is useless");
});

test("someone who already belongs to a business, or an unknown person, is refused and nothing is created", async () => {
  const taken = setup([{ ...dana(), claims: { businessId: "other", role: "employee" } }]);
  await assert.rejects(taken.adopt({ uid: "u1", businessId: "acme-co", businessName: "Acme", platformCeilingUsdMonthly: 5 }), /already belongs/);
  assert.equal((await taken.store.listBusinesses()).length, 0);

  const missing = setup([]);
  await assert.rejects(missing.adopt({ uid: "ghost", businessId: "acme-co", businessName: "Acme", platformCeilingUsdMonthly: 5 }), /not found/);
});

test("bad business details and a taken Business ID are refused", async () => {
  const { adopt } = setup([dana(), { uid: "u2", email: "sam@gmail.com", displayName: null, claims: undefined }]);
  await assert.rejects(adopt({ uid: "u1", businessId: "Bad ID!", businessName: "Acme", platformCeilingUsdMonthly: 5 }), /Business ID/);
  await assert.rejects(adopt({ uid: "u1", businessId: "admin", businessName: "Acme", platformCeilingUsdMonthly: 5 }), /reserved/);
  await assert.rejects(adopt({ uid: "u1", businessId: "acme-co", businessName: "A", platformCeilingUsdMonthly: 5 }), /business name/);
  await assert.rejects(adopt({ uid: "u1", businessId: "acme-co", businessName: "Acme", platformCeilingUsdMonthly: -1 }), /ceiling/);
  await adopt({ uid: "u1", businessId: "acme-co", businessName: "Acme", platformCeilingUsdMonthly: 5 });
  await assert.rejects(adopt({ uid: "u2", businessId: "acme-co", businessName: "Acme", platformCeilingUsdMonthly: 5 }), /already taken/);
});

test("if the sign-in claims cannot be set, the new owner record is switched off", async () => {
  const { adopt, store } = setup([dana()], { failClaims: true });
  await assert.rejects(adopt({ uid: "u1", businessId: "acme-co", businessName: "Acme", platformCeilingUsdMonthly: 5 }), /auth down/);
  assert.equal((await store.getMember("acme-co__dana.k"))?.status, "disabled");
});

test("member names are made safe from whatever the person's name or email is", () => {
  assert.equal(memberNameFor({ email: "x@y.com", displayName: "Dana K" }), "dana.k");
  assert.equal(memberNameFor({ email: "Sam_Lee+tag@gmail.com", displayName: null }), "sam_lee.tag");
  assert.equal(memberNameFor({ email: null, displayName: "名前" }), "owner");
  assert.equal(memberNameFor({ email: null, displayName: null }), "owner");
});
