import assert from "node:assert/strict";
import test from "node:test";

import type { Firestore } from "firebase-admin/firestore";
import { updateProfile } from "./update-profile";

function fixture(takenBy?: string) {
  const writes: Record<string, unknown>[] = [];
  const owners: string[] = [];
  const db = {
    collection: (name: string) => {
      assert.equal(name, "profiles");
      return {
        doc: (id: string) => {
          owners.push(id);
          return { set: async (value: Record<string, unknown>, options: unknown) => {
            assert.deepEqual(options, { merge: true });
            writes.push(value);
          } };
        },
        where: () => ({ limit: () => ({ get: async () => ({
          empty: !takenBy, docs: takenBy ? [{ id: takenBy }] : [],
        }) }) }),
      };
    },
  } as unknown as Firestore;
  const tool = updateProfile({ userId: "owner-1", adminDb: db });
  return { writes, owners, execute: tool.execute! };
}

test("chat profile changes merge only supplied fields for the authenticated owner", async () => {
  const { execute, writes, owners } = fixture();
  const result = await execute({ full_name: "New name", business_name: "My company" }, { toolCallId: "test", messages: [] });
  assert.deepEqual(result, { success: true });
  assert.deepEqual(owners, ["owner-1"]);
  assert.equal(writes[0].full_name, "New name");
  assert.equal(writes[0].business_name, "My company");
  assert.equal(writes[0].timezone, undefined);
  assert.equal(writes[0].plan, undefined);
  assert.equal(writes[0].username, undefined);
});

test("chat username changes normalize lookup values and reject another owner's handle", async () => {
  const free = fixture();
  assert.deepEqual(await free.execute({ username: "@Jane_Doe" }, { toolCallId: "test", messages: [] }), { success: true });
  assert.equal(free.writes[0].username, "jane_doe");
  assert.equal(free.writes[0].username_lower, "jane_doe");
  const taken = fixture("owner-2");
  assert.deepEqual(await taken.execute({ username: "Jane_Doe" }, { toolCallId: "test", messages: [] }), { success: false, error: "Username is already taken." });
  assert.equal(taken.writes.length, 0);
});

test("chat profile edits reject unsafe photos and permit explicit field clearing", async () => {
  const current = fixture();
  assert.deepEqual(await current.execute({ avatar_url: "javascript:alert(1)" }, { toolCallId: "test", messages: [] }), { success: false, error: "Profile photo URL is invalid." });
  assert.equal(current.writes.length, 0);
  await current.execute({ avatar_url: "", bio: "", username: "" }, { toolCallId: "test", messages: [] });
  assert.equal(current.writes[0].avatar_url, null);
  assert.equal(current.writes[0].username_lower, null);
  assert.equal(current.writes[0].bio, "");
});
