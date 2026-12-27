import assert from "node:assert/strict";
import test from "node:test";

import { ActionError, isValidName, isWorkspacePath, planAction } from "../actions.mjs";

const argv = (action) => planAction(action).steps.map((step) => step.argv ?? step);

test("a click becomes one xdotool call", () => {
  assert.deepEqual(argv({ type: "click", x: 10, y: 20 }), [["xdotool", "mousemove", "10", "20", "click", "1"]]);
  assert.deepEqual(argv({ type: "click", x: 10, y: 20, button: "right", double: true }), [
    ["xdotool", "mousemove", "10", "20", "click", "--repeat", "2", "--delay", "80", "3"],
  ]);
});

test("off-screen points are refused", () => {
  assert.throws(() => planAction({ type: "click", x: 1024, y: 0 }), ActionError);
  assert.throws(() => planAction({ type: "move", x: -1, y: 5 }), ActionError);
  assert.throws(() => planAction({ type: "drag", from: [0, 0], to: [5000, 1] }), ActionError);
});

test("typed text is one argument, so it can never become a command", () => {
  const text = "hello; rm -rf / $(whoami) `id`";
  assert.deepEqual(argv({ type: "type", text }), [["xdotool", "type", "--delay", "12", "--", text]]);
});

test("keys are named for xdotool and validated", () => {
  assert.deepEqual(argv({ type: "key", keys: ["ctrl", "l"] }), [["xdotool", "key", "--", "ctrl+l"]]);
  assert.deepEqual(argv({ type: "key", keys: ["enter"] }), [["xdotool", "key", "--", "Return"]]);
  assert.throws(() => planAction({ type: "key", keys: ["a; ls"] }), ActionError);
});

test("open takes web addresses and absolute files only", () => {
  assert.deepEqual(planAction({ type: "open", target: "https://example.com" }).steps, [
    { argv: ["chromium", "https://example.com"], detach: true },
  ]);
  assert.deepEqual(planAction({ type: "open", target: "/vercel/sandbox/a.pdf" }).steps[0].argv, ["chromium", "file:///vercel/sandbox/a.pdf"]);
  assert.throws(() => planAction({ type: "open", target: "javascript:alert(1)" }), ActionError);
  assert.throws(() => planAction({ type: "open", target: "ftp://x" }), ActionError);
});

test("launch maps friendly names and refuses anything shell-like", () => {
  assert.deepEqual(planAction({ type: "launch", app: "firefox" }).steps[0].argv, ["firefox-esr"]);
  assert.deepEqual(planAction({ type: "launch", app: "writer" }).steps[0].argv, ["libreoffice", "--writer"]);
  assert.throws(() => planAction({ type: "launch", app: "x;reboot" }), ActionError);
});

test("scroll, wait and unknown actions", () => {
  assert.deepEqual(argv({ type: "scroll", direction: "down", amount: 2 }), [["xdotool", "click", "--repeat", "2", "--delay", "40", "5"]]);
  assert.throws(() => planAction({ type: "scroll", direction: "down", amount: 99 }), ActionError);
  assert.throws(() => planAction({ type: "wait", ms: 60_000 }), ActionError);
  assert.throws(() => planAction({ type: "format-disk" }), ActionError);
});

test("names and paths are checked before docker sees them", () => {
  assert.equal(isValidName("rearvy-agent-0123456789abcdef0123456789abcdef"), true);
  assert.equal(isValidName("x; rm -rf /"), false);
  assert.equal(isValidName("../etc"), false);
  assert.equal(isWorkspacePath("/vercel/sandbox/downloads/a.exe"), true);
  assert.equal(isWorkspacePath("/etc/passwd"), false);
  assert.equal(isWorkspacePath("/vercel/sandbox/../etc/passwd"), false);
  assert.equal(isWorkspacePath("/vercel/sandboxx/a"), false);
});

import { planDom } from "../actions.mjs";

test("page operations are validated before they reach the browser", () => {
  assert.deepEqual(planDom({ op: "snapshot" }), { op: "snapshot" });
  assert.deepEqual(planDom({ op: "click", id: 3 }), { op: "click", id: 3 });
  assert.deepEqual(planDom({ op: "type", id: 2, text: "hello", submit: true }), { op: "type", id: 2, text: "hello", submit: true });
  assert.deepEqual(planDom({ op: "navigate", url: " https://example.com " }), { op: "navigate", url: "https://example.com" });
  assert.throws(() => planDom({ op: "click", id: "x; ls" }), ActionError);
  assert.throws(() => planDom({ op: "navigate", url: "javascript:alert(1)" }), ActionError);
  assert.throws(() => planDom({ op: "press", key: "F12" }), ActionError);
  assert.throws(() => planDom({ op: "eval", code: "1" }), ActionError);
});
