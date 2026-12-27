import test from "node:test";
import assert from "node:assert/strict";

import { normalizeSignInSite, readSignInRequest, signInAnswer, siteDisplayName } from "./sign-in-request.ts";

test("normalizeSignInSite reduces urls to a bare domain and rejects junk", () => {
  assert.equal(normalizeSignInSite("https://www.Instagram.com/accounts/login?x=1"), "instagram.com");
  assert.equal(normalizeSignInSite("fiverr.com:443"), "fiverr.com");
  assert.equal(normalizeSignInSite("not a site"), "");
  assert.equal(normalizeSignInSite("localhost"), "");
  assert.equal(normalizeSignInSite(42), "");
});

test("siteDisplayName names the registrable part", () => {
  assert.equal(siteDisplayName("instagram.com"), "Instagram");
  assert.equal(siteDisplayName("account.ycombinator.com"), "Ycombinator");
});

test("readSignInRequest recognizes only the sign-in purposes", () => {
  assert.equal(readSignInRequest({ purpose: "clip_video_approval" }), null);
  assert.equal(readSignInRequest({}), null);
  assert.equal(readSignInRequest({ purpose: "sign_in" }), null, "a login card needs a site");
  assert.deepEqual(readSignInRequest({ purpose: "sign_in", site: "https://instagram.com", alternateProvider: "facebook" }), {
    mode: "login",
    site: "instagram.com",
    siteName: "Instagram",
    alternate: { provider: "facebook", site: "facebook.com", name: "Facebook" },
  });
  assert.equal(readSignInRequest({ purpose: "verification_code", site: "fiverr.com", alternateProvider: "facebook" })?.alternate, null);
  assert.equal(readSignInRequest({ purpose: "connect_google" })?.mode, "connect-google");
  assert.equal(readSignInRequest({ purpose: "sign_in", site: "x.com", alternateProvider: "toString" })?.alternate, null);
});

test("signInAnswer never carries a password", () => {
  const saved = signInAnswer("saved", { siteName: "Instagram", username: "sina" });
  assert.equal(saved.choice, "saved");
  assert.match(saved.answer, /Instagram login for sina/);
  const alt = signInAnswer("alternate", { siteName: "Instagram", alternateName: "Facebook", alternateSite: "facebook.com" });
  assert.equal(alt.choice, "use_facebook");
  assert.match(alt.answer, /signInWith "facebook\.com"/);
});
