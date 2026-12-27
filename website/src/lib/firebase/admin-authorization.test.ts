import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { DecodedIdToken, UserRecord } from "firebase-admin/auth";
import { adminAuth } from "./admin";
import { requireRearvyAdmin } from "./admin-authorization";
import { requireAuth } from "./middleware";

function request(token?: string) {
  return new NextRequest("http://localhost/api/admin", {
    headers: token === undefined ? {} : { Authorization: token },
  });
}

function decodedToken(uid: string, claims: Record<string, unknown> = {}): DecodedIdToken {
  return {
    aud: "demo-rearvy",
    auth_time: 1,
    exp: 3601,
    firebase: { identities: {}, sign_in_provider: "password" },
    iat: 1,
    iss: "https://securetoken.google.com/demo-rearvy",
    sub: uid,
    uid,
    ...claims,
  };
}

test("Firebase middleware rejects absent and invalid credentials", async (t) => {
  let verifications = 0;
  t.mock.method(adminAuth, "verifyIdToken", async () => {
    verifications += 1;
    throw new Error("invalid token");
  });

  for (const header of [undefined, "Basic invalid", "Bearer invalid"]) {
    const result = await requireAuth(request(header));
    assert.equal(result.user, null);
    assert.equal(result.error?.status, 401);
  }
  assert.equal(verifications, 1);
});

test("Firebase middleware returns the verified identity and tenant claims", async (t) => {
  t.mock.method(adminAuth, "verifyIdToken", async (token: string) => {
    assert.equal(token, "valid-token");
    return decodedToken("verified-user", { email: "user@example.test", businessId: "business-1", role: "member" });
  });

  const result = await requireAuth(request("Bearer valid-token"));
  assert.equal(result.error, null);
  assert.equal(result.user?.uid, "verified-user");
  assert.equal(result.user?.email, "user@example.test");
  assert.equal(result.user?.claims?.businessId, "business-1");
});

test("admin access uses current server-side claims or the configured UID list", async (t) => {
  const previous = process.env.REARVY_ADMIN_UIDS;
  t.after(() => {
    if (previous === undefined) delete process.env.REARVY_ADMIN_UIDS;
    else process.env.REARVY_ADMIN_UIDS = previous;
  });
  process.env.REARVY_ADMIN_UIDS = "allowlisted, another-user";

  t.mock.method(adminAuth, "verifyIdToken", async (token: string) => decodedToken(token, { admin: true }));
  t.mock.method(adminAuth, "getUser", async (uid: string) => ({
    uid,
    customClaims: uid === "claimed-admin" ? { admin: true } : {},
  }) as UserRecord);

  const regular = await requireRearvyAdmin(request("Bearer ordinary-user"));
  assert.equal(regular.user, null);
  assert.equal(regular.error?.status, 403);

  const claimed = await requireRearvyAdmin(request("Bearer claimed-admin"));
  assert.equal(claimed.error, null);
  assert.equal(claimed.user?.uid, "claimed-admin");

  const allowlisted = await requireRearvyAdmin(request("Bearer allowlisted"));
  assert.equal(allowlisted.error, null);
  assert.equal(allowlisted.user?.uid, "allowlisted");
});
