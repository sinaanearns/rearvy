const assert = require("node:assert/strict");
const test = require("node:test");

const { isAppBlobUrl } = require("./app-blob-url.cjs");

const APP = "http://localhost:3000/chat";

test("a blob made by the app's own origin may open in a viewer", () => {
  assert.equal(isAppBlobUrl("blob:http://localhost:3000/3f1c2b7a-0e0d-4a55-9a3a-1c1f0a9d2f11", APP), true);
  assert.equal(isAppBlobUrl("blob:https://app.rearvy.com/abc", "https://app.rearvy.com"), true);
});

test("a blob from another origin, another port or another scheme is refused", () => {
  assert.equal(isAppBlobUrl("blob:http://localhost:3001/abc", APP), false);
  assert.equal(isAppBlobUrl("blob:https://evil.example/abc", APP), false);
  assert.equal(isAppBlobUrl("blob:http://127.0.0.1:3000/abc", APP), false);
  assert.equal(isAppBlobUrl("blob:https://localhost:3000/abc", APP), false);
});

test("anything that is not a blob URL is refused here", () => {
  for (const url of ["http://localhost:3000/x", "https://example.com", "file:///C:/secret.pdf", "javascript:alert(1)", "data:text/html,hi", "blob:null/abc", "not a url", ""]) {
    assert.equal(isAppBlobUrl(url, APP), false, url);
  }
  assert.equal(isAppBlobUrl("blob:http://localhost:3000/abc", "not a url"), false);
});
