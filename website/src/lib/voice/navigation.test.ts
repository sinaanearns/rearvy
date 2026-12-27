import assert from "node:assert/strict";
import test from "node:test";
import { parseNavigation, VoiceNavigation } from "./navigation";

test("only whole navigation requests match", () => {
  for (const text of ["don't scroll down", "scroll down then click", "press enter", "guide drive next tab", "next tab?"]) {
    assert.equal(parseNavigation(text), null);
  }
  assert.deepEqual(parseNavigation("Please previous tab.")?.step?.action,
    { type: "keyPress", key: "tab", modifiers: ["control", "shift"] });
});

test("guidance and previews cannot dispatch or prime repeat", async () => {
  const session = new VoiceNavigation();
  for (const text of ["guide next tab", "dry run scroll left", "preview page up", "again"]) {
    await session.run(parseNavigation(text)!, "owner", async () => assert.fail("unexpected input"));
  }
});

test("repeat is limited to a successful scroll and the same account", async () => {
  const session = new VoiceNavigation();
  const workflows: unknown[] = [];
  const run = (text: string, uid = "me", ok = true) =>
    session.run(parseNavigation(text)!, uid, async workflow => { workflows.push(workflow); return { ok }; });
  await run("drive scroll down");
  await run("again", "someone else");
  assert.equal(workflows.length, 1);
  await run("a little more");
  for (const workflow of workflows) assert.deepEqual((workflow as { steps: unknown[] }).steps,
    [{ id: "navigate", name: "scroll down", action: { type: "scroll", direction: "down", amount: 5 }, timeout: 5000 }]);
  await run("scroll up", "me", false);
  await run("again");
  assert.equal(workflows.length, 3);
});
