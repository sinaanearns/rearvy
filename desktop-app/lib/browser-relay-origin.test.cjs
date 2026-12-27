"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");

const { isTrustedRelayOrigin, isTrustedRelayRequest } = require("./browser-relay.cjs");

test("the browser relay accepts the extension, the local setup page and the app", () => {
  for (const origin of [
    "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
    "moz-extension://11111111-2222-3333-4444-555555555555",
    "safari-web-extension://abc",
    "http://localhost:3000",
    "http://127.0.0.1:8765",
    // Hosts the website's isLocalRearvyHost() routes to the fetch bridge.
    "http://[::1]:3000",
    "http://0.0.0.0:3000",
    "http://rearvy.localhost:3000",
    "file://",
    undefined,
    "",
  ]) {
    assert.equal(isTrustedRelayOrigin(origin), true, `${String(origin)} must be allowed`);
  }
});

test("an ordinary website cannot reach the relay's command queue", () => {
  // The relay listens on loopback, but any page the user browses can still
  // reach a loopback port. These must not be able to mint a pairing code.
  for (const origin of [
    "https://evil.example",
    "http://evil.example",
    "https://www.rearvy.com",
    "https://localhost.evil.example",
    "https://127.0.0.1.evil.example",
    "null",
    "not a url",
  ]) {
    assert.equal(isTrustedRelayOrigin(origin), false, `${origin} must be refused`);
  }
});

const RELAY_HOST = "127.0.0.1:48732";

function relayRequest(overrides = {}) {
  const { headers = {}, ...rest } = overrides;
  return {
    method: "GET",
    path: "/extension/poll",
    ...rest,
    headers: { host: RELAY_HOST, ...headers },
  };
}

test("the extension's own polling and the local site still reach the relay", () => {
  const allowed = [
    // Extension service-worker fetch(): CORS mode, no Origin on a GET.
    relayRequest({ headers: { "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors" } }),
    // Extension POST carries its origin.
    relayRequest({
      method: "POST",
      path: "/extension/result",
      headers: { origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop" },
    }),
    // The website's fetch bridge on localhost.
    relayRequest({ method: "POST", path: "/pairing-code", headers: { origin: "http://localhost:3000" } }),
    // Non-browser client (no Fetch Metadata) and a URL typed by the user.
    relayRequest({ path: "/status" }),
    relayRequest({ path: "/status", headers: { "sec-fetch-site": "none", "sec-fetch-mode": "navigate" } }),
    // The setup page calling back to its own origin, and a link to it.
    relayRequest({ path: "/status", headers: { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" } }),
    relayRequest({
      path: "/browser-relay/setup",
      headers: { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate" },
    }),
    relayRequest({ headers: { host: "localhost:48732", "sec-fetch-mode": "cors" } }),
  ];

  for (const request of allowed) {
    assert.equal(isTrustedRelayRequest(request), true, JSON.stringify(request));
  }
});

test("drive-by and DNS-rebinding requests cannot drain the command queue", () => {
  const refused = [
    // <img src="http://127.0.0.1:48732/extension/poll?..."> from any website.
    relayRequest({ headers: { "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors" } }),
    relayRequest({ headers: { "sec-fetch-site": "same-site", "sec-fetch-mode": "no-cors" } }),
    // A top-level navigation from another site to a side-effecting GET.
    relayRequest({ headers: { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate" } }),
    // A rebinding page is same-origin, so it sends no Origin — but its Host
    // header still names the attacker domain.
    relayRequest({ headers: { host: "rebind.evil.example:48732", "sec-fetch-site": "same-origin" } }),
    relayRequest({ path: "/status", headers: { host: "rebind.evil.example:48732" } }),
    relayRequest({ headers: { host: "" } }),
    // Untrusted Origin is still refused.
    relayRequest({ method: "POST", path: "/pairing-code", headers: { origin: "https://evil.example" } }),
    relayRequest({ method: "POST", path: "/pairing-code", headers: { origin: "https://localhost.evil.example" } }),
  ];

  for (const request of refused) {
    assert.equal(isTrustedRelayRequest(request), false, JSON.stringify(request));
  }
});
