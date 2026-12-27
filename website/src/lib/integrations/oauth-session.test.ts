import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest, NextResponse } from "next/server";

import {
  clearOAuthSessionCookies,
  getOAuthSessionUserId,
  setOAuthSessionCookies,
} from "./oauth-session";

function requestFromResponseCookies(response: NextResponse): NextRequest {
  const cookiePairs = response.cookies
    .getAll()
    .filter((cookie) => cookie.value.length > 0)
    .map((cookie) => `${cookie.name}=${cookie.value}`);
  return new NextRequest("http://localhost:3000/api/integrations/github/callback", {
    headers: cookiePairs.length > 0 ? { cookie: cookiePairs.join("; ") } : {},
  });
}

test("setOAuthSessionCookies signs the session and getOAuthSessionUserId verifies it", () => {
  const response = NextResponse.next();
  setOAuthSessionCookies(response, "github_oauth", "state-abc", "user-123");

  const request = requestFromResponseCookies(response);
  assert.equal(getOAuthSessionUserId(request, "github_oauth"), "user-123");
});

test("getOAuthSessionUserId rejects unsigned or forged uid cookies", () => {
  const forged = new NextRequest("http://localhost:3000/api/integrations/github/callback", {
    headers: {
      cookie: "github_oauth_state=state-abc; github_oauth_uid=victim-uid",
    },
  });
  assert.equal(getOAuthSessionUserId(forged, "github_oauth"), null);

  const badSig = new NextRequest("http://localhost:3000/api/integrations/github/callback", {
    headers: {
      cookie: "github_oauth_state=state-abc; github_oauth_uid=victim-uid; github_oauth_sig=bad",
    },
  });
  assert.equal(getOAuthSessionUserId(badSig, "github_oauth"), null);
});

test("getOAuthSessionUserId rejects tampered uid or state after signing", () => {
  const response = NextResponse.next();
  setOAuthSessionCookies(response, "stripe_oauth", "state-1", "user-1");

  const sig = response.cookies.get("stripe_oauth_sig")?.value ?? "";
  assert.ok(sig.length > 0);

  const tamperedUser = new NextRequest("http://localhost:3000/api/integrations/stripe/callback", {
    headers: {
      cookie: `stripe_oauth_state=state-1; stripe_oauth_uid=user-2; stripe_oauth_sig=${sig}`,
    },
  });
  assert.equal(getOAuthSessionUserId(tamperedUser, "stripe_oauth"), null);

  const tamperedState = new NextRequest("http://localhost:3000/api/integrations/stripe/callback", {
    headers: {
      cookie: `stripe_oauth_state=state-2; stripe_oauth_uid=user-1; stripe_oauth_sig=${sig}`,
    },
  });
  assert.equal(getOAuthSessionUserId(tamperedState, "stripe_oauth"), null);
});

test("clearOAuthSessionCookies clears state, uid, and signature cookies", () => {
  const response = NextResponse.next();
  clearOAuthSessionCookies(response, "shopify_oauth");

  assert.equal(response.cookies.get("shopify_oauth_state")?.value, "");
  assert.equal(response.cookies.get("shopify_oauth_uid")?.value, "");
  assert.equal(response.cookies.get("shopify_oauth_sig")?.value, "");
});
