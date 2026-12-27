import assert from "node:assert/strict";
import test from "node:test";
import { splitLinks } from "./text-links.ts";

const links = (text: string) => splitLinks(text).filter(part => part.type === "link").map(part => part.value);

test("a link in a sentence is split out and the full stop stays text", () => {
  assert.deepEqual(splitLinks("See https://example.com/docs. Then continue."), [
    { type: "text", value: "See " },
    { type: "link", value: "https://example.com/docs" },
    { type: "text", value: ". Then continue." },
  ]);
});

test("trailing punctuation is trimmed but a bracket the link opened is kept", () => {
  assert.deepEqual(links("(see https://example.com/a)"), ["https://example.com/a"]);
  assert.deepEqual(links("https://en.wikipedia.org/wiki/Rust_(language)"), ["https://en.wikipedia.org/wiki/Rust_(language)"]);
  assert.deepEqual(links('He said "https://example.com/x", then left!'), ["https://example.com/x"]);
  assert.deepEqual(links("a https://example.com/q?a=1&b=2; b"), ["https://example.com/q?a=1&b=2"]);
});

test("several links keep the text between them in order", () => {
  const parts = splitLinks("one https://a.example/1 two http://b.example/2 three");
  assert.deepEqual(parts.map(part => part.value), ["one ", "https://a.example/1", " two ", "http://b.example/2", " three"]);
});

test("only web links become links", () => {
  assert.deepEqual(links("javascript:alert(1) data:text/html,hi file:///C:/x ftp://host/x"), []);
  assert.deepEqual(links("https:// alone, and http://"), []);
  assert.deepEqual(splitLinks("no links here"), [{ type: "text", value: "no links here" }]);
  assert.deepEqual(splitLinks(""), []);
});

test("joining the parts always gives the original text back", () => {
  for (const text of ["x https://a.example/p?q=1. y", "(https://a.example)", "https://a.example/a,https://b.example/b", "plain"]) {
    assert.equal(splitLinks(text).map(part => part.value).join(""), text);
  }
});
