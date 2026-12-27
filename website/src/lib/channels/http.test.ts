import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";

import {
  TtlCache,
  assertPublicChannelUrl,
  clip,
  fetchPublicText,
  isNonPublicAddress,
} from "./http.ts";
import { ChannelBackendError } from "./types.ts";

test("isNonPublicAddress rejects loopback, private, link-local and reserved IPv4", () => {
  for (const address of [
    "0.0.0.0",
    "10.1.2.3",
    "127.0.0.1",
    "100.64.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
  ]) {
    assert.equal(isNonPublicAddress(address), true, address);
  }
});

test("isNonPublicAddress accepts public IPv4", () => {
  for (const address of ["8.8.8.8", "1.1.1.1", "140.82.112.3", "172.32.0.1", "100.63.255.255"]) {
    assert.equal(isNonPublicAddress(address), false, address);
  }
});

test("isNonPublicAddress rejects non-public IPv6, including wrapped IPv4", () => {
  for (const address of [
    "::",
    "::1",
    "fe80::1",
    "fc00::1",
    "fd12:3456::1",
    "ff02::1",
    "2001:db8::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:10.0.0.1",
    "::ffff:169.254.169.254",
    "64:ff9b::a00:1",
    "2002:7f00:1::1",
  ]) {
    assert.equal(isNonPublicAddress(address), true, address);
  }
});

test("isNonPublicAddress accepts public IPv6 and refuses unparseable input", () => {
  assert.equal(isNonPublicAddress("2606:4700:4700::1111"), false);
  assert.equal(isNonPublicAddress("2a00:1450:4001:81b::200e"), false);
  assert.equal(isNonPublicAddress("::ffff:8.8.8.8"), false);
  assert.equal(isNonPublicAddress("not-an-ip"), true);
  assert.equal(isNonPublicAddress("1.2.3"), true);
});

test("assertPublicChannelUrl blocks internal targets before any request", () => {
  const blocked = [
    "http://localhost/feed",
    "http://127.0.0.1/",
    "http://[::1]/",
    "http://169.254.169.254/latest/meta-data/",
    "http://intranet/feed",
    "https://service.internal/",
    "https://printer.local/",
    "https://example.com:8080/feed",
  ];
  for (const url of blocked) {
    assert.throws(() => assertPublicChannelUrl(url), ChannelBackendError, url);
  }
});

test("assertPublicChannelUrl rejects other schemes and embedded credentials", () => {
  for (const url of ["ftp://example.com/", "file:///etc/passwd", "javascript:alert(1)", "https://user:pw@example.com/"]) {
    assert.throws(() => assertPublicChannelUrl(url), ChannelBackendError, url);
  }
  assert.throws(() => assertPublicChannelUrl("not a url"), ChannelBackendError);
});

test("assertPublicChannelUrl allows ordinary public links", () => {
  assert.equal(assertPublicChannelUrl("https://example.com/feed.xml").hostname, "example.com");
  assert.equal(assertPublicChannelUrl("http://example.com:80/").hostname, "example.com");
});

test("fetchPublicText never reaches a local server, even when it answers", async () => {
  let reached = false;
  const server = http.createServer((_req, res) => {
    reached = true;
    res.end("secret");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  try {
    await assert.rejects(fetchPublicText(`http://127.0.0.1:${port}/`), ChannelBackendError);
    await assert.rejects(fetchPublicText(`http://localhost:${port}/`), ChannelBackendError);
    assert.equal(reached, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("TtlCache expires entries and evicts the oldest when full", () => {
  const cache = new TtlCache<string>(1000, 2);
  cache.set("a", "1", 0);
  cache.set("b", "2", 0);
  assert.equal(cache.get("a", 500), "1");
  assert.equal(cache.get("a", 1000), undefined);

  cache.set("x", "1", 0);
  cache.set("y", "2", 0);
  cache.set("z", "3", 0);
  assert.equal(cache.get("x", 1), undefined);
  assert.equal(cache.get("z", 1), "3");
});

test("clip shortens long text and leaves short text alone", () => {
  assert.equal(clip("  hello  ", 10), "hello");
  assert.equal(clip("abcdefghij", 5), "abcd…");
  assert.equal(clip(null, 5), "");
});
