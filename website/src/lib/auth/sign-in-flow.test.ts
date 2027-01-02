import assert from "node:assert/strict";
import test from "node:test";
import { authSwitchHref, getAppleSignInError, getGoogleSignInError, isExpiredFirebaseKey, resolveAuthRedirect } from "./sign-in-flow";

test("Firebase key expiry is distinct from a rejected password or expired user session", () => {
  assert.equal(isExpiredFirebaseKey("auth/api-key-expired.-please-renew-the-api-key."), true);
  assert.equal(isExpiredFirebaseKey("auth/api-key-expired"), true);
  assert.equal(isExpiredFirebaseKey("auth/invalid-credential"), false);
  assert.equal(isExpiredFirebaseKey("auth/user-token-expired"), false);
});

test("authentication preserves workspace, billing, and settings destinations", () => {
  for (const path of ["/chat/new", "/payment/checkout", "/settings?tab=apikeys&state=hello%2Fworld", "/business/dashboard"]) {
    assert.equal(resolveAuthRedirect(path), path);
  }
  assert.equal(resolveAuthRedirect(" /chat/new "), "/chat/new");
  assert.equal(resolveAuthRedirect("/chatdashboard"), "/chat");
  assert.equal(resolveAuthRedirect("/chatdashbord"), "/chat");
});

test("authentication rejects external URLs, backslashes, encoded separators, and control characters", () => {
  for (const path of [null, undefined, "", "https://other.example", "//other.example", "/\\other.example", "/%2fother.example", "/%5cother.example", "javascript:alert(1)", "/chat\n/new"]) {
    assert.equal(resolveAuthRedirect(path), "/chat/new", String(path));
  }
  assert.equal(resolveAuthRedirect("//other.example", "/chat"), "/chat");
});

test("sign-in and sign-up links preserve the return destination and Shopify claim", () => {
  const redirect = "/settings?tab=apikeys&state=return%2Fhere";
  for (const route of ["/login", "/signup"] as const) {
    const url = new URL(authSwitchHref(route, redirect, "shop.myshopify.com"), "https://www.rearvy.com");
    assert.equal(url.pathname, route);
    assert.equal(url.searchParams.get("redirect"), redirect);
    assert.equal(url.searchParams.get("claim_shop"), "shop.myshopify.com");
  }
  assert.equal(new URL(authSwitchHref("/login", "//other.example", null), "https://www.rearvy.com").searchParams.get("redirect"), "/chat/new");
});

test("Google sign-in maps the 28444 console setup error", () => {
  const error = new Error("During begin sign in: [28444] Developer console is not set up correctly.");
  assert.match(getGoogleSignInError(error) ?? "", /Google provider|authorized JavaScript origins/);
});

test("Google sign-in maps popup cancellation", () => {
  assert.match(
    getGoogleSignInError({ code: "auth/popup-closed-by-user" }) ?? "",
    /blocked or closed/
  );
});

test("Apple sign-in explains disabled provider and popup cancellation", () => {
  assert.match(getAppleSignInError({ code: "auth/operation-not-allowed" }) ?? "", /not enabled/);
  assert.match(getAppleSignInError({ code: "auth/popup-closed-by-user" }) ?? "", /blocked or closed/);
});
