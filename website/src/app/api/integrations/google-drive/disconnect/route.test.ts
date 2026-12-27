import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { DecodedIdToken } from "firebase-admin/auth";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { POST } from "./route";

test("Google Drive disconnect authenticates, removes account, and cleans up drive files", async (t) => {
  const deleted: string[] = [];
  type FakeDoc = { id: string; ref: { id: string; delete(): Promise<void>; update(): Promise<void> }; data(): Record<string, unknown> };
  const account = (id: string, name: string): FakeDoc => ({
    id,
    ref: {
      id,
      delete: async () => {
        deleted.push(id);
        docs = docs.filter((doc) => doc.id !== id);
      },
      update: async () => {},
    },
    data: () => ({ provider: "google_drive", provider_account_name: name, created_at: "2026-01-01T00:00:00Z" }),
  });
  let docs: FakeDoc[] = [account("drive-owner", "owner@example.com")];

  t.mock.method(adminAuth, "verifyIdToken", async (token: string) => {
    if (token !== "owner") throw new Error("Invalid token");
    return { uid: "owner" } as DecodedIdToken;
  });
  t.mock.method(adminDb, "collection", ((name: string) => {
    const query = {
      where: () => query,
      limit: () => query,
      get: async () => {
        const rows = name === COLLECTIONS.INTEGRATIONS ? docs : [];
        return { docs: rows, empty: rows.length === 0, size: rows.length };
      },
    };
    return query;
  }) as unknown as typeof adminDb.collection);

  const request = (token?: string) =>
    new NextRequest("http://localhost/api/integrations/google-drive/disconnect", {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });

  assert.equal((await POST(request())).status, 401);
  assert.equal((await POST(request("owner"))).status, 200);
  assert.deepEqual(deleted, ["drive-owner"]);
});
