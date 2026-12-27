"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");

const {
  isLoopbackHostHeader,
  isLoopbackHostname,
  isLoopbackHttpOrigin,
} = require("./local-origin.cjs");

test("loopback origins are trusted by exact host, on any port", () => {
  for (const origin of [
    "http://localhost",
    "http://localhost:3000",
    "https://localhost:8443",
    "http://127.0.0.1:5173",
    "http://[::1]:3000",
    "http://rearvy.localhost:3000",
    "http://LOCALHOST:3000",
    "http://localhost:3000/some/path?query=1",
  ]) {
    assert.equal(isLoopbackHttpOrigin(origin), true, `${origin} must be trusted`);
  }
});

test("hosts that only start with a loopback name are refused", () => {
  // These passed the old `startsWith("http://localhost")` check, which let a
  // remote page drive the terminal IPC after a same-tab navigation.
  for (const origin of [
    "http://localhost.evil.example",
    "https://localhost.evil.example:3000",
    "http://127.0.0.1.nip.io:8080",
    "http://127.0.0.1.evil.example",
    "http://localhostevil.example",
    "http://evil.example/localhost",
    "http://localhost@evil.example",
    "ftp://localhost",
    "file:///C:/Windows",
    "null",
    "",
    "not a url",
    undefined,
  ]) {
    assert.equal(isLoopbackHttpOrigin(origin), false, `${String(origin)} must be refused`);
  }
});

test("loopback hostnames are matched exactly", () => {
  assert.equal(isLoopbackHostname("localhost"), true);
  assert.equal(isLoopbackHostname("app.localhost"), true);
  assert.equal(isLoopbackHostname("[::1]"), true);
  assert.equal(isLoopbackHostname("localhost.evil.example"), false);
  assert.equal(isLoopbackHostname("127.0.0.2"), false);
});

test("Host headers from a DNS-rebinding page are refused", () => {
  assert.equal(isLoopbackHostHeader("127.0.0.1:48732"), true);
  assert.equal(isLoopbackHostHeader("localhost:48732"), true);
  assert.equal(isLoopbackHostHeader("[::1]:48732"), true);
  assert.equal(isLoopbackHostHeader("rebind.evil.example:48732"), false);
  assert.equal(isLoopbackHostHeader("localhost.evil.example:48732"), false);
  assert.equal(isLoopbackHostHeader("localhost@evil.example"), false);
  assert.equal(isLoopbackHostHeader(""), false);
  assert.equal(isLoopbackHostHeader(undefined), false);
});
