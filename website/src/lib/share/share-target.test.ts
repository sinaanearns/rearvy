import assert from "node:assert/strict";
import test from "node:test";

import { buildSharedPrompt, hasShareContent, safeSharedUrl } from "./share-target";

test("only web links are accepted", () => {
  assert.equal(safeSharedUrl("https://example.com/a?b=1"), "https://example.com/a?b=1");
  assert.equal(safeSharedUrl("javascript:alert(1)"), null);
  assert.equal(safeSharedUrl("file:///etc/passwd"), null);
  assert.equal(safeSharedUrl("data:text/html,hi"), null);
  assert.equal(safeSharedUrl("not a url"), null);
  assert.equal(safeSharedUrl(null), null);
});

test("title, text and link become a draft that ends ready for the person's own words", () => {
  assert.equal(
    buildSharedPrompt({ title: "Pricing page", text: "Look at this", url: "https://acme.com/pricing" }),
    "Pricing page\nLook at this\nhttps://acme.com/pricing\n\n"
  );
});

test("a link already inside the text is not repeated, and a repeated title is dropped", () => {
  assert.equal(buildSharedPrompt({ title: "Look", text: "Look", url: null }), "Look\n\n");
  assert.equal(
    buildSharedPrompt({ text: "Check https://acme.com/x now", url: "https://acme.com/x" }),
    "Check https://acme.com/x now\n\n"
  );
});

test("unsafe links and control characters are removed, and the draft is bounded", () => {
  assert.equal(buildSharedPrompt({ text: "hi\u0000there", url: "javascript:alert(1)" }), "hithere\n\n");
  assert.equal(buildSharedPrompt({ text: "x".repeat(10_000) }).length <= 2500, true);
  assert.equal(buildSharedPrompt({}), "");
});

test("empty shares are recognised", () => {
  assert.equal(hasShareContent({}), false);
  assert.equal(hasShareContent({ title: "  ", url: "ftp://x" }), false);
  assert.equal(hasShareContent({ url: "https://acme.com" }), true);
});
