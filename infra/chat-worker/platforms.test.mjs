import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import worker from "./index.ts";
import { Connections } from "./connections.ts";
import { googleScope, isGoogle } from "../../website/src/lib/integrations/chat-oauth.ts";
import { authHosts, services, serviceIds, slug } from "../../website/src/lib/integrations/chat-services.ts";

const base = "https://rearvy-chat.sinaan030.workers.dev";
const challenge = "3010:" + "d".repeat(64);
function setup(configured = true) {
  const items = new Map();
  const env = { CONNECTION_KEY: randomBytes(32).toString("base64") };
  if (configured) {
    for (const prefix of [
      "GOOGLE",
      "GITHUB",
      "LINKEDIN",
      "NOTION",
      "SLACK",
      "MICROSOFT",
      "STRIPE",
      "RAZORPAY",
    ]) {
      env[prefix + "_CLIENT_ID"] = "client";
      env[prefix + "_CLIENT_SECRET"] = "test-secret";
    }
    Object.assign(env, {
      SHOPIFY_API_KEY: "client",
      SHOPIFY_API_SECRET: "test-secret",
      META_APP_ID: "client",
      META_APP_SECRET: "test-secret",
    });
  }
  const storage = {
    get: (k) => items.get(k),
    put: (k, v) => items.set(k, v),
    delete: (k) => items.delete(k),
    list: ({ prefix }) => new Map([...items].filter(([k]) => k.startsWith(prefix))),
    setAlarm: () => {},
  };
  const service = new Connections({ storage, id: "c".repeat(64) }, env);
  const ask = (path, body) =>
    service.fetch(
      new Request(base + path, {
        headers: { "X-Rearvy-Handoff": challenge },
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      }),
    );
  return { ask, items, service };
}
const examples = {
  google_drive: { files: [{ name: "item" }] },
  youtube: { items: [{ snippet: { title: "item" } }] },
  google_analytics: { accountSummaries: [{ displayName: "item" }] },
  instagram: { data: [{ instagram_business_account: { username: "item" } }] },
  facebook: { data: [{ name: "item" }] },
  github: [{ full_name: "item" }],
  linkedin: { name: "item" },
  excel: { value: [{ name: "item" }] },
  slack: { ok: true, channels: [{ name: "item" }] },
  notion: { results: [{ id: "item" }] },
  stripe: { data: [{ status: "item" }] },
  razorpay: { items: [{ status: "item" }] },
  shopify: { data: { products: { nodes: [{ title: "item" }] } } },
};
for (const id of serviceIds.filter((x) => !["gmail", "google_calendar"].includes(x))) {
  test(id + " authenticates, returns to desktop, reads, and disconnects", async (t) => {
    const { ask, items, service } = setup();
    const start = "/api/integrations/" + slug(id) + "/connect" + (id === "shopify" ? "?shop=example" : "");
    const noAuth = await worker.fetch(new Request(base + start), {
      IP_LIMIT: { limit: () => ({ success: true }) },
    });
    assert.equal(noAuth.status, 401);
    assert.equal((await setup(false).ask(start)).status, 503);
    const link = await (await ask(start)).json();
    assert.equal(link.desktopReturn, true);
    const auth = new URL(link.url);
    assert.equal(auth.hostname, id === "shopify" ? "example.myshopify.com" : authHosts[id]);
    assert.ok(!link.url.includes("test-secret"));
    const callback = new URL(auth.searchParams.get("redirect_uri"));
    callback.searchParams.set("code", "temporary");
    callback.searchParams.set("state", auth.searchParams.get("state"));
    const env = { CONNECTIONS: { idFromString: (v) => v, get: () => service } };
    if (id === "shopify") {
      callback.searchParams.set("shop", "example.myshopify.com");
      callback.searchParams.set("timestamp", String(Math.floor(Date.now() / 1000)));
      assert.equal((await worker.fetch(new Request(callback), env)).status, 400);
      callback.searchParams.sort();
      callback.searchParams.set(
        "hmac",
        createHmac("sha256", "test-secret").update(callback.searchParams.toString()).digest("hex"),
      );
    }
    const result = await worker.fetch(new Request(callback), env);
    assert.equal(result.status, 303);
    const proof = new URL(result.headers.get("Location")).hash.split(".")[1];
    const confirm = { provider: id, code: proof };
    assert.equal((await setup().ask("/api/integrations/google/confirm", confirm)).status, 400);
    let calls = 0;
    t.mock.method(globalThis, "fetch", async (url, init) => {
      calls++;
      if (calls === 1 || url.includes("oauth2.googleapis.com"))
        return Response.json({
          razorpay_account_id: "merchant",
          access_token: "private-token",
          refresh_token: "private-refresh",
          scope: isGoogle(id) ? googleScope(id) : "read",
        });
      if (url.includes("userinfo") && isGoogle(id))
        return Response.json({ email: "owner@example.org", email_verified: true });
      assert.equal(
        init.headers.Authorization || init.headers["X-Shopify-Access-Token"],
        id === "shopify" ? "private-token" : "Bearer private-token",
      );
      return Response.json(examples[id]);
    });
    assert.equal((await ask("/api/integrations/google/confirm", confirm)).status, 200);
    assert.equal((await ask("/api/integrations/google/confirm", confirm)).status, 400);
    assert.doesNotMatch(JSON.stringify([...items]), /private-token|private-refresh/);
    const [account] = (await (await ask("/api/integrations/connected")).json()).integrations;
    assert.equal(account.provider, id);
    const before = calls;
    assert.match(
      (await (await ask("/read", { question: "Connect " + services[id] })).json()).text,
      /is connected/,
    );
    assert.equal(calls, before);
    const query = { question: "Check my " + services[id] };
    assert.match((await (await ask("/read", query)).json()).text, /item/);
    assert.ok((await ask("/api/integrations/google/remove", { id: account.id })).ok);
    assert.match((await (await ask("/read", query)).json()).text, /Connect your/);
  });
}
test("Shopify rejects external domains", async () => {
  const { ask } = setup();
  for (const shop of ["", "example.org", "store.myshopify.com.example.org", "store@evil.org"])
    assert.equal((await ask("/api/integrations/shopify/connect?shop=" + shop)).status, 400);
});

test("web callback returns a one-time proof to the fixed website only", async () => {
  const { service } = setup();
  const channel = "f".repeat(64);
  const start = (headers) =>
    service.fetch(new Request(base + "/api/integrations/github/connect", { headers }));
  assert.equal((await start({ "X-Rearvy-Handoff": "web:https://other.invalid" })).status, 400);
  const link = await (await start({ "X-Rearvy-Handoff": "web:" + channel })).json();
  assert.equal(link.webReturn, true);
  const auth = new URL(link.url);
  const callback = new URL(auth.searchParams.get("redirect_uri"));
  callback.searchParams.set("code", "unexchanged");
  callback.searchParams.set("state", auth.searchParams.get("state"));
  const env = { CONNECTIONS: { idFromString: (v) => v, get: () => service } };
  const result = await worker.fetch(new Request(callback), env);
  assert.equal(result.status, 303);
  const url = new URL(result.headers.get("location"));
  assert.equal(url.origin + url.pathname, "https://www.rearvy.com/connection-return");
  assert.ok(url.hash.startsWith("#" + channel + "."));
  assert.equal(url.search, "");
  assert.equal((await worker.fetch(new Request(callback), env)).status, 400);
});
