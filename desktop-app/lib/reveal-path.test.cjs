"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { getOpenableUrl, getRevealablePath } = require("./reveal-path.cjs");

const home = path.resolve("/home/maya");
const options = { roots: [home], exists: () => true };

test("a file inside the profile folder can be revealed", () => {
  const file = path.join(home, "Documents", "2025 Tax Returns", "Form 1040.pdf");
  assert.equal(getRevealablePath(file, options), file);
});

test("paths outside the profile, relative paths and traversal are refused", () => {
  assert.equal(getRevealablePath(path.resolve("/etc/passwd"), options), null);
  assert.equal(getRevealablePath(path.join(home, "..", "other", "x.pdf"), options), null);
  assert.equal(getRevealablePath("Documents/x.pdf", options), null);
  assert.equal(getRevealablePath(home, options), null, "the root itself is not a file to reveal");
  assert.equal(getRevealablePath(path.join(home, "Documents", "..", "..", "etc", "x"), options), null);
});

test("network shares, device paths, empty and oversized input are refused", () => {
  assert.equal(getRevealablePath("\\\\server\\share\\x.pdf", options), null);
  assert.equal(getRevealablePath("//server/share/x.pdf", options), null);
  assert.equal(getRevealablePath("", options), null);
  assert.equal(getRevealablePath(undefined, options), null);
  assert.equal(getRevealablePath(path.join(home, "a".repeat(2000)), options), null);
  assert.equal(getRevealablePath(path.join(home, "a\0b"), options), null);
});

test("a path that does not exist is refused", () => {
  assert.equal(getRevealablePath(path.join(home, "Documents", "gone.pdf"), { roots: [home], exists: () => false }), null);
});

test("a sibling folder whose name merely starts like the root is not inside it", () => {
  assert.equal(getRevealablePath(path.resolve("/home/maya-evil/x.pdf"), options), null);
});

test("only plain https links open", () => {
  assert.equal(getOpenableUrl("https://drive.google.com/file/d/1"), "https://drive.google.com/file/d/1");
  assert.equal(getOpenableUrl("http://drive.google.com/x"), null);
  assert.equal(getOpenableUrl("javascript:alert(1)"), null);
  assert.equal(getOpenableUrl("file:///C:/Windows/System32/cmd.exe"), null);
  assert.equal(getOpenableUrl("https://user:pass@example.com/"), null);
  assert.equal(getOpenableUrl("not a url"), null);
  assert.equal(getOpenableUrl(""), null);
});
