import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { DecodedIdToken } from "firebase-admin/auth";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { POST } from "./route";

test("profile initialization persists an authenticated user's profile", async (t) => {
  t.mock.method(adminAuth, "verifyIdToken", async () => ({ uid: "owner", email: "owner@example.test" }) as DecodedIdToken);
  let written: Record<string, unknown> | undefined;
  t.mock.method(adminDb, "collection", (() => ({
    doc: () => ({
      get: async () => ({ data: () => ({}) }),
      set: async (data: Record<string, unknown>) => { written = data; },
    }),
    where: () => ({ limit: () => ({ get: async () => ({ empty: true, docs: [] }) }) }),
  })) as unknown as typeof adminDb.collection);

  const response = await POST(new NextRequest("http://localhost/api/auth/initialize-profile", {
    method: "POST",
    headers: { Authorization: "Bearer token", "Content-Type": "application/json" },
    body: JSON.stringify({ fullName: "Test User" }),
  }));

  assert.equal(response.status, 200);
  assert.equal((await response.json()).success, true);
  assert.equal(written?.username, "test_user");
  assert.equal(written?.email, "owner@example.test");
});

test("profile initialization reports a database failure without exposing details", async (t) => {
  t.mock.method(adminAuth, "verifyIdToken", async () => ({ uid: "owner" }) as DecodedIdToken);
  t.mock.method(adminDb, "collection", (() => ({
    doc: () => ({ get: async () => { throw new Error("sensitive database error"); } }),
  })) as unknown as typeof adminDb.collection);

  const response = await POST(new NextRequest("http://localhost/api/auth/initialize-profile", {
    method: "POST",
    headers: { Authorization: "Bearer token", "Content-Type": "application/json" },
    body: JSON.stringify({ fullName: "Test" }),
  }));

  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.success, undefined);
  assert.doesNotMatch(JSON.stringify(body), /sensitive database error/);
});
