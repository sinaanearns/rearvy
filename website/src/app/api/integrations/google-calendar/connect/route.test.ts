import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { DecodedIdToken } from "firebase-admin/auth";
import { adminAuth } from "@/lib/firebase/admin";
import { GET as connectCalendar } from "./route";
import { GET as connectYouTube } from "../../youtube/connect/route";
import { GET as connectAnalytics } from "../../google-analytics/connect/route";

test("Google connections enforce auth, minimal service scopes, and owner-bound OAuth state", async t => {
  t.mock.method(adminAuth, "verifyIdToken", async () => ({ uid: "owner" }) as DecodedIdToken);
  const names = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_OAUTH_REDIRECT_ORIGIN"] as const;
  const original = names.map(name => process.env[name]);
  t.after(() => names.forEach((name, index) => {
    if (original[index] === undefined) delete process.env[name];
    else process.env[name] = original[index];
  }));
  process.env.GOOGLE_CLIENT_ID = "test-client";
  process.env.GOOGLE_CLIENT_SECRET = "test-secret";
  process.env.GOOGLE_OAUTH_REDIRECT_ORIGIN = "http://localhost:3000";
  const providers = [
    { connect: connectCalendar, prefix: "gcal_oauth", scopes: [
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/userinfo.email",
      "https://www.googleapis.com/auth/userinfo.profile",
    ] },
    { connect: connectYouTube, prefix: "youtube_oauth", scopes: [
      "https://www.googleapis.com/auth/youtube.readonly",
      "https://www.googleapis.com/auth/yt-analytics.readonly",
    ] },
    { connect: connectAnalytics, prefix: "ga4_oauth", scopes: [
      "https://www.googleapis.com/auth/analytics.readonly",
    ] },
  ];
  const states = new Set<string>();
  for (const { connect, prefix, scopes } of providers) {
    const url = "http://localhost:3000/api/integrations/connect?userId=other";
    assert.equal((await connect(new NextRequest(url))).status, 401);
    const response = await connect(new NextRequest(url, { headers: { Authorization: "Bearer owner" } }));
    assert.equal(response.status, 200);
    const authUrl = new URL((await response.json()).url);
    assert.equal(authUrl.origin, "https://accounts.google.com");
    assert.deepEqual(authUrl.searchParams.get("scope")?.split(" "), scopes);
    assert.equal(authUrl.searchParams.get("redirect_uri"), "http://localhost:3000/api/integrations/google-analytics/callback");
    assert.equal(authUrl.searchParams.get("access_type"), "offline");
    const state = authUrl.searchParams.get("state")!;
    assert.match(state, /^[a-f0-9]{32}$/);
    assert.ok(!states.has(state));
    states.add(state);
    assert.equal(response.cookies.get(`${prefix}_state`)?.value, state);
    assert.equal(response.cookies.get(`${prefix}_uid`)?.value, "owner");
    assert.equal(response.cookies.get(`${prefix}_state`)?.httpOnly, true);
    delete process.env.GOOGLE_CLIENT_SECRET;
    assert.equal((await connect(new NextRequest(url, { headers: { Authorization: "Bearer owner" } }))).status, 503);
    process.env.GOOGLE_CLIENT_SECRET = "test-secret";
  }
});
