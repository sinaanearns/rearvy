import assert from "node:assert/strict";
import test from "node:test";

import { seedBetaInvites } from "../../agent-test-support";
import { InMemoryFirestore } from "../../in-memory-firestore";
import { runAgentDesktopDom } from "./agent-desktop";
import { createDesktopDomTools, pageForModel } from "./desktop-ai";
import type { DesktopDriver, DomOp, DomPage } from "./desktop-driver";

const PAGE: DomPage = {
  url: "https://example.com/",
  title: "Example",
  text: "x".repeat(2_000),
  elements: [
    { id: 1, tag: "input", type: "text", text: "Email" },
    { id: 2, tag: "a", text: "Sign up", href: "/signup" },
    { id: 3, tag: "button", text: "Go", disabled: true },
  ],
};

test("the model sees a short page: numbered elements first, text cut", () => {
  const seen = pageForModel(PAGE);
  assert.equal(seen.text.length, 700);
  assert.deepEqual(seen.elements[1], { n: 2, tag: "a", text: "Sign up", href: "/signup" });
  assert.deepEqual(seen.elements[2], { n: 3, tag: "button", text: "Go", disabled: true });
});

test("each tool turns into one page operation", async () => {
  const ops: DomOp[] = [];
  const tools = createDesktopDomTools(async (op) => {
    ops.push(op);
    return { page: PAGE };
  }) as Record<string, { execute: (input: never, options: never) => Promise<unknown> }>;
  const call = (name: string, input: unknown) => tools[name].execute(input as never, {} as never);
  await call("pageSnapshot", {});
  await call("pageClick", { n: 2 });
  await call("pageType", { n: 1, text: "me@example.com", submit: true });
  await call("pagePress", { key: "enter" });
  await call("pageScroll", { direction: "down" });
  await call("pageGoTo", { url: "https://example.com/x" });
  assert.deepEqual(ops, [
    { op: "snapshot" },
    { op: "click", id: 2 },
    { op: "type", id: 1, text: "me@example.com", submit: true },
    { op: "press", key: "enter" },
    { op: "scroll", direction: "down", amount: undefined },
    { op: "navigate", url: "https://example.com/x" },
  ]);
});

test("a DOM step is metered, previews the screen, and says so when the desktop cannot do it", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await seedBetaInvites(db, "alice");
  const png = Buffer.from("not-a-real-png");
  const make = (withDom: boolean): DesktopDriver => ({
    open: async () => ({
      width: 1024,
      height: 768,
      act: async () => undefined,
      screenshot: async () => png,
      stop: async () => undefined,
      ...(withDom ? { dom: async () => PAGE } : {}),
    }),
    destroy: async () => undefined,
  });
  const deps = (driver: DesktopDriver) => ({
    desktopDriver: driver,
    env: { AGENT_COMPUTER_ENABLED: "1", VERCEL: "1" },
    now: () => Date.parse("2026-10-08T12:00:00.000Z"),
    newId: () => "d1",
  });
  const done = await runAgentDesktopDom(db, "alice", { op: { op: "snapshot" } }, deps(make(true)));
  assert.equal(done.page.title, "Example");
  assert.ok(done.secondsCharged > 0);
  await assert.rejects(
    () => runAgentDesktopDom(db, "alice", { op: { op: "snapshot" } }, { ...deps(make(false)), newId: () => "d2" }),
    /desktop host/
  );
});
