import assert from "node:assert/strict";
import test from "node:test";
import { createDesktopAccountSync } from "./desktop-account-sync";

function channel() {
  const sent: unknown[] = [];
  let closed = false;
  return { sent, get closed() { return closed; }, onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
    postMessage(message: unknown) { sent.push(message); }, close() { closed = true; },
    receive(data: unknown) { this.onmessage?.({ data } as MessageEvent<unknown>); } };
}

test("a dock holding the previous account reloads once after auth hydration; no credentials cross the channel", () => {
  const wire = channel();
  let reloads = 0;
  const sync = createDesktopAccountSync({ channel: wire, overlay: true, getUserId: () => "old", reload: () => reloads++ });
  wire.receive({ type: "account", userId: "new" });
  assert.equal(reloads, 0, "wait for Firebase's initial persistence hydration");
  sync.accountChanged();
  assert.equal(reloads, 1);
  wire.receive({ type: "account", userId: "new" });
  assert.equal(reloads, 1);
  assert.deepEqual(wire.sent, [{ type: "request" }, { type: "request" }]);
  sync.dispose();
  assert.equal(wire.closed, true);
  assert.equal(wire.onmessage, null);
});

test("matching accounts and invalid hints do not reload; logout invalidates the dock account", () => {
  const wire = channel();
  let reloads = 0;
  const sync = createDesktopAccountSync({ channel: wire, overlay: true, getUserId: () => "same", reload: () => reloads++ });
  sync.accountChanged();
  for (const message of [null, { type: "account" }, { type: "account", userId: 123 }, { type: "account", userId: "same" }]) wire.receive(message);
  assert.equal(reloads, 0);
  wire.receive({ type: "account", userId: null });
  assert.equal(reloads, 1);
});

test("main window answers a late dock's request and announces account changes only after hydration", () => {
  const wire = channel();
  let owner: string | null = "first";
  const sync = createDesktopAccountSync({ channel: wire, overlay: false, getUserId: () => owner, reload: () => assert.fail("main window must not reload") });
  wire.receive({ type: "request" });
  assert.equal(wire.sent.length, 0);
  sync.accountChanged();
  owner = "second";
  sync.accountChanged();
  wire.receive({ type: "request" });
  owner = null;
  sync.accountChanged();
  assert.deepEqual(wire.sent, [
    { type: "account", userId: "first" }, { type: "account", userId: "second" },
    { type: "account", userId: "second" }, { type: "account", userId: null },
  ]);
});
