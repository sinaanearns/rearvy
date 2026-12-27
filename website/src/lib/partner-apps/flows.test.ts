import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";

import { GET as discovery } from "@/app/.well-known/openid-configuration/route";
import { POST as token } from "@/app/api/oauth/token/route";
import { POST as partner } from "@/app/api/partner-apps/[action]/route";
import { adminAuth } from "@/lib/firebase/admin";
import { partnerApps } from "./registry";
import { generateSigningJwk, toPublicJwk, verifyIdToken } from "./signing";

const issuer = "https://www.rearvy.example";
const embedOrigin = "https://crm-embed.example";
const callback = "https://crm.example/api/auth/rearvy/callback";
const client = { clientId: "crm-partner", clientSecret: "test-client-secret" };
const isLoopback = (host: string | undefined) => /^127\.0\.0\.1:\d+$/.test(host ?? "");
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const useEmulators = isLoopback(authHost) &&
  isLoopback(process.env.FIRESTORE_EMULATOR_HOST) &&
  process.env.FIREBASE_PROJECT_ID === "demo-rearvy-partners";

function installRegistry(enabled = true) {
  process.env.REARVY_PARTNER_ISSUER = issuer;
  process.env.REARVY_PARTNER_APPS = JSON.stringify([{
    id: "crm", name: "Test CRM", listingId: "crm-listing",
    clientId: client.clientId, secretHash: createHash("sha256").update(client.clientSecret).digest("hex"),
    subjectSalt: "test-only-salt-for-pairwise-identity", verifiedOrigins: ["https://crm.example", embedOrigin],
    redirectUri: callback, embedUrl: embedOrigin + "/api/auth/rearvy/embed", enabled,
  }]);
}

test("partner registry validates distinct origins and discovery exposes only identity scopes", () => {
  installRegistry();
  assert.equal(partnerApps()[0].embedUrl, embedOrigin + "/api/auth/rearvy/embed");
  return discovery().json().then((config) => {
    assert.equal(config.issuer, issuer);
    assert.deepEqual(config.scopes_supported, ["openid", "email"]);
    assert.deepEqual(config.code_challenge_methods_supported, ["S256"]);
  });
});

test("signed-in partner launch, OIDC and revocation against Firebase emulators", { skip: !useEmulators }, async () => {
  installRegistry();
  const email = `person-${randomUUID()}@example.test`;
  const password = randomUUID();
  const user = await adminAuth.createUser({ email, password, emailVerified: true });
  const signIn = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  assert.equal(signIn.status, 200);
  const { idToken } = await signIn.json();
  const context = (action: string) => ({ params: Promise.resolve({ action }) });
  function send(action: string, payload: object) {
    return partner(new Request(issuer + "/api/partner-apps/" + action, {
      method: "POST", headers: { Authorization: "Bearer " + idToken, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }), context(action));
  }
  function bootstrap(kind: "web" | "desktop", ticket: string, origin = issuer) {
    return partner(new Request(issuer + "/api/partner-apps/" + kind, {
      method: "POST", headers: { Origin: origin }, body: new URLSearchParams({ appId: "crm", ticket }),
    }), context(kind));
  }
  const sessionId = randomUUID();
  const launchRequest = { appId: "crm", sessionId, desktop: false, consent: false };
  const key = await generateSigningJwk();
  process.env.REARVY_OIDC_SIGNING_KEYS = JSON.stringify([key]);

  try {
    assert.equal((await send("launch", launchRequest)).status, 409);
    const started = await send("launch", { ...launchRequest, consent: true });
    assert.equal(started.status, 200);
    const launch = await started.json();
    assert.equal((await bootstrap("web", launch.ticket, "https://wrong.example")).status, 403);
    const workspace = await bootstrap("web", launch.ticket);
    assert.equal(workspace.status, 200);
    assert.match(workspace.headers.get("content-security-policy") ?? "", /frame-src https:\/\/crm-embed\.example/);
    const html = await workspace.text();
    const ticket = /name="ticket" value="([A-Za-z0-9_-]{43})"/.exec(html)?.[1];
    assert.ok(ticket);
    assert.doesNotMatch(html, new RegExp(launch.ticket));
    assert.equal((await bootstrap("web", launch.ticket)).status, 400);
    const redeemBody = { ...client, ticket, origin: embedOrigin };
    assert.equal((await send("redeem", { ...redeemBody, clientSecret: "wrong" })).status, 401);
    assert.equal((await send("redeem", { ...redeemBody, origin: "https://wrong.example" })).status, 403);
    const concurrent = await Promise.all([send("redeem", redeemBody), send("redeem", redeemBody)]);
    assert.deepEqual(concurrent.map((result) => result.status).sort(), [200, 400]);
    const redeemed = await concurrent.find((response) => response.ok)?.json();
    assert.equal(redeemed?.identity.email, email);
    assert.equal(redeemed?.identity.email_verified, true);
    assert.equal(redeemed?.launchId, launch.launchId);
    const validation = { ...client, launchId: launch.launchId };
    assert.equal((await send("validate", validation)).status, 200);

    const verifier = "v".repeat(64);
    const authorization = {
      client_id: client.clientId, redirect_uri: callback, response_type: "code",
      scope: "openid email", state: randomUUID(), nonce: randomUUID(),
      code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
    };
    assert.equal((await send("authorize", { ...authorization, scope: "openid email ai" })).status, 400);
    assert.equal((await send("authorize", { ...authorization, redirect_uri: callback + "/other" })).status, 400);
    const approved = await send("authorize", authorization);
    assert.equal(approved.status, 200);
    const redirect = new URL((await approved.json()).redirect);
    assert.equal(redirect.searchParams.get("state"), authorization.state);
    const code = redirect.searchParams.get("code");
    assert.ok(code);
    const tokenRequest = (codeVerifier: string) => token(new Request(issuer + "/api/oauth/token", {
      method: "POST",
      body: new URLSearchParams({
        client_id: client.clientId, client_secret: client.clientSecret, code, code_verifier: codeVerifier,
        redirect_uri: callback, grant_type: "authorization_code",
      }),
    }));
    assert.equal((await tokenRequest("x".repeat(64))).status, 400);
    const exchanged = await tokenRequest(verifier);
    assert.equal(exchanged.status, 200);
    const result = await exchanged.json();
    const verified = await verifyIdToken(result.id_token, { keys: [toPublicJwk(key)] }, { issuer, audience: client.clientId });
    assert.equal(verified.payload.nonce, authorization.nonce);
    assert.equal(verified.payload.sub, redeemed?.identity.sub);
    assert.equal(result.refresh_token, undefined);
    assert.equal((await tokenRequest(verifier)).status, 400);

    const desktop = await send("launch", { ...launchRequest, desktop: true });
    assert.equal(desktop.status, 200);
    const desktopLaunch = await desktop.json();
    assert.equal((await bootstrap("web", desktopLaunch.ticket)).status, 400);
    const desktopPage = await bootstrap("desktop", desktopLaunch.ticket);
    assert.equal(desktopPage.status, 200);
    assert.equal(desktopPage.headers.get("x-frame-options"), "DENY");
    assert.equal((await send("disconnect", { appId: "crm" })).status, 200);
    assert.equal((await send("validate", validation)).status, 403);
    assert.equal((await send("launch", launchRequest)).status, 409);

    async function openConnected(consent: boolean) {
      const issued = await (await send("launch", { ...launchRequest, consent })).json();
      const document = await bootstrap("web", issued.ticket);
      assert.equal(document.status, 200);
      const issuedTicket = /name="ticket" value="([A-Za-z0-9_-]{43})"/.exec(await document.text())?.[1];
      assert.ok(issuedTicket);
      assert.equal((await send("redeem", { ...redeemBody, ticket: issuedTicket })).status, 200);
      return issued;
    }

    const reopened = await openConnected(true);
    const reopenedValidation = { ...client, launchId: reopened.launchId };
    assert.equal((await send("validate", validation)).status, 403);
    assert.equal((await send("validate", reopenedValidation)).status, 200);
    assert.equal((await send("close", { launchId: reopened.launchId, closeSecret: reopened.closeSecret })).status, 200);
    assert.equal((await send("validate", reopenedValidation)).status, 403);

    const fresh = await openConnected(false);
    const freshValidation = { ...client, launchId: fresh.launchId };
    assert.equal((await send("validate", freshValidation)).status, 200);
    installRegistry(false);
    assert.equal((await send("validate", freshValidation)).status, 401);
    installRegistry();
    assert.equal((await send("sign-out", { sessionId })).status, 200);
    assert.equal((await send("validate", freshValidation)).status, 403);
    assert.equal((await send("launch", launchRequest)).status, 401);
    await adminAuth.updateUser(user.uid, { emailVerified: false });
    assert.equal((await send("launch", { ...launchRequest, sessionId: randomUUID() })).status, 403);
  } finally {
    await adminAuth.deleteUser(user.uid);
  }
});
