import assert from "node:assert/strict";
import test from "node:test";

import { MemberEmailTakenError, createMemberUser, type UserOps } from "./create-member-user";

const input = { email: "dana@acme.members.example.test", password: "a-long-password", displayName: "dana" };

function ops(existing: { uid: string; claims?: Record<string, unknown> } | null) {
  const state = { existing, removed: [] as string[], created: [] as string[] };
  const userOps: UserOps = {
    async create() {
      if (state.existing) throw Object.assign(new Error("exists"), { code: "auth/email-already-exists" });
      state.created.push("new-uid");
      return { uid: "new-uid" };
    },
    async findByEmail() {
      return state.existing ? { uid: state.existing.uid, claims: state.existing.claims } : null;
    },
    async remove(uid) {
      state.removed.push(uid);
      state.existing = null;
    },
  };
  return { userOps, state };
}

test("a free email just creates the account", async () => {
  const { userOps, state } = ops(null);
  assert.equal(await createMemberUser(userOps, input), "new-uid");
  assert.deepEqual(state.removed, []);
});

test("an account with no business claims is a squatter and is replaced", async () => {
  const { userOps, state } = ops({ uid: "squatter" });
  assert.equal(await createMemberUser(userOps, input), "new-uid");
  assert.deepEqual(state.removed, ["squatter"]);
});

test("an account that carries business claims is never touched", async () => {
  const { userOps, state } = ops({ uid: "real", claims: { businessId: "acme", role: "employee" } });
  await assert.rejects(createMemberUser(userOps, input), MemberEmailTakenError);
  assert.deepEqual(state.removed, []);
});

test("other failures are passed through and nothing is removed", async () => {
  const state = { removed: 0 };
  const userOps: UserOps = {
    async create() {
      throw Object.assign(new Error("quota"), { code: "auth/quota-exceeded" });
    },
    async findByEmail() {
      return null;
    },
    async remove() {
      state.removed += 1;
    },
  };
  await assert.rejects(createMemberUser(userOps, input), /quota/);
  assert.equal(state.removed, 0);
});

test("an account that vanishes between the two calls is reported, not retried forever", async () => {
  const userOps: UserOps = {
    async create() {
      throw Object.assign(new Error("exists"), { code: "auth/email-already-exists" });
    },
    async findByEmail() {
      return null;
    },
    async remove() {},
  };
  await assert.rejects(createMemberUser(userOps, input), MemberEmailTakenError);
});
