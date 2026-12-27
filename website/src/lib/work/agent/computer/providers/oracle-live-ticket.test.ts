import assert from "node:assert/strict";
import test from "node:test";

import { oracleComputerNameFor } from "./oracle-host-client";
import { liveViewUrl, signLiveTicket } from "./oracle-live-ticket";

const env = { ORACLE_DESKTOP_URL: "http://127.0.0.1:8787", ORACLE_DESKTOP_TOKEN: "k".repeat(40) };

test("the live address is a WebSocket URL carrying a ticket for the owner's own computer", () => {
  const url = new URL(liveViewUrl("user-1", env, 1_000) ?? "");
  assert.equal(url.protocol, "ws:");
  assert.equal(url.pathname, "/live");
  const [payload] = (url.searchParams.get("ticket") ?? "").split(".");
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  assert.equal(claims.n, oracleComputerNameFor("user-1"));
  assert.equal(claims.e, 121_000);
});

test("an https host gives wss and a separate public address wins", () => {
  const secure = liveViewUrl("u", { ...env, ORACLE_DESKTOP_URL: "https://desk.example.com" });
  assert.match(secure ?? "", /^wss:\/\/desk\.example\.com\/live\?ticket=/);
  const pub = liveViewUrl("u", { ...env, ORACLE_DESKTOP_PUBLIC_URL: "https://live.example.com/" });
  assert.match(pub ?? "", /^wss:\/\/live\.example\.com\/live\?ticket=/);
});

test("there is no live address without a configured host, and tickets differ per secret", () => {
  assert.equal(liveViewUrl("u", {}), null);
  assert.notEqual(signLiveTicket("a".repeat(40), "n", 5), signLiveTicket("b".repeat(40), "n", 5));
});
