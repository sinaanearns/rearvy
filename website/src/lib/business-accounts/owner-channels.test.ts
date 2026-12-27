import assert from "node:assert/strict";
import test from "node:test";

import { createOwnerChannelNotifier, type OwnerChannelPorts } from "./owner-channels";

type Conn = { id: string };

function setup(options: { connections?: Conn[]; failOn?: string; listFails?: boolean } = {}) {
  const claimed = new Set<string>();
  const sent: Array<{ id: string; text: string }> = [];
  const ports: OwnerChannelPorts<Conn> = {
    listConnections: async () => {
      if (options.listFails) throw new Error("db down");
      return options.connections ?? [{ id: "tg" }, { id: "wa" }];
    },
    connectionId: (c) => c.id,
    claim: async ({ key }) => {
      if (claimed.has(key)) return false;
      claimed.add(key);
      return true;
    },
    send: async (c, text) => {
      if (c.id === options.failOn) throw new Error("channel down");
      sent.push({ id: c.id, text });
      return { ok: true };
    },
  };
  return { notifier: createOwnerChannelNotifier(ports), sent };
}

test("a notice goes to every linked channel, once", async () => {
  const { notifier, sent } = setup();
  assert.equal(await notifier.notify({ userId: "u1", key: "cap:2026-10", text: "Spending limit reached." }), 2);
  assert.deepEqual(sent.map((s) => s.id), ["tg", "wa"]);
  assert.equal(await notifier.notify({ userId: "u1", key: "cap:2026-10", text: "Spending limit reached." }), 0, "the same notice is not repeated");
  assert.equal(await notifier.notify({ userId: "u1", key: "cap:2026-11", text: "Spending limit reached." }), 2, "a new notice is");
});

test("a failing channel does not stop the others, and an unavailable list sends nothing", async () => {
  const failing = setup({ failOn: "tg" });
  assert.equal(await failing.notifier.notify({ userId: "u1", key: "k", text: "Hello" }), 1);
  assert.deepEqual(failing.sent.map((s) => s.id), ["wa"]);

  const down = setup({ listFails: true });
  assert.equal(await down.notifier.notify({ userId: "u1", key: "k", text: "Hello" }), 0);
});

test("an owner with no linked channel, or an empty message, sends nothing", async () => {
  assert.equal(await setup({ connections: [] }).notifier.notify({ userId: "u1", key: "k", text: "Hello" }), 0);
  assert.equal(await setup().notifier.notify({ userId: "u1", key: "k", text: "   " }), 0);
});

test("long messages are cut to a phone-sized length", async () => {
  const { notifier, sent } = setup({ connections: [{ id: "tg" }] });
  await notifier.notify({ userId: "u1", key: "k", text: "x".repeat(2000) });
  assert.equal(sent[0].text.length, 600);
});
