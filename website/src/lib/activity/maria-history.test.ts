import assert from "node:assert/strict";
import test from "node:test";

import { messageText, selectMariaHistory, toMariaHistoryItem, type MariaStoredMessage } from "./maria-history";

const at = (minutes: number) => new Date(Date.UTC(2026, 9, 13, 12, minutes)).toISOString();

test("only the words of the conversation count, never tool parts", () => {
  const message: MariaStoredMessage = {
    id: "m1",
    role: "assistant",
    created_at: at(1),
    parts: [
      { type: "tool-searchWeb", state: "output-available", output: { results: ["secret"] } },
      { type: "reasoning", text: "thinking out loud" },
      { type: "text", text: "I found three options." },
    ],
  };
  assert.equal(messageText(message), "I found three options.");
  assert.deepEqual(toMariaHistoryItem(message), { id: "m1", speaker: "maria", text: "I found three options.", created_at: at(1) });
});

test("plain content is used when there are no text parts", () => {
  assert.equal(toMariaHistoryItem({ id: "m2", role: "user", content: "  What is on my calendar? ", created_at: at(2) })?.text, "What is on my calendar?");
});

test("tool-only turns, empty turns, other roles and undated turns are dropped", () => {
  assert.equal(toMariaHistoryItem({ id: "a", role: "assistant", created_at: at(1), parts: [{ type: "tool-runTerminal", state: "output-available" }] }), null);
  assert.equal(toMariaHistoryItem({ id: "b", role: "user", content: "   ", created_at: at(1) }), null);
  assert.equal(toMariaHistoryItem({ id: "c", role: "system", content: "rules", created_at: at(1) }), null);
  assert.equal(toMariaHistoryItem({ id: "d", role: "user", content: "hi" }), null);
});

test("history is newest first, searchable, bounded, and long turns are clipped", () => {
  const messages: MariaStoredMessage[] = [
    { id: "1", role: "user", content: "Remind me about the invoice", created_at: at(1) },
    { id: "2", role: "assistant", content: "Done, I set a reminder.", created_at: at(2) },
    { id: "3", role: "assistant", parts: [{ type: "tool-x" }], created_at: at(3) },
    { id: "4", role: "user", content: "x".repeat(2000), created_at: at(4) },
  ];
  assert.deepEqual(selectMariaHistory(messages).map((item) => item.id), ["4", "2", "1"]);
  assert.equal(selectMariaHistory(messages)[0].text.length, 600);
  assert.deepEqual(selectMariaHistory(messages, { query: " REMIND " }).map((item) => item.id), ["2", "1"]);
  assert.equal(selectMariaHistory(messages, { limit: 1 }).length, 1);
});

test("Firestore timestamps are understood", () => {
  const stamp = { seconds: Date.UTC(2026, 9, 13, 12, 0) / 1000 };
  assert.equal(toMariaHistoryItem({ id: "t", role: "user", content: "hi", created_at: stamp })?.created_at, "2026-10-13T12:00:00.000Z");
});

test("history turns become list entries that keep who spoke and when", async () => {
  const { mariaHistoryToActivities } = await import("./maria-history");
  const [first] = mariaHistoryToActivities([{ id: "m1", speaker: "maria", text: "It is a terminal.", created_at: "2026-10-15T10:00:00.000Z" }]);
  assert.deepEqual(first, {
    id: "m1", kind: "chat", title: "It is a terminal.", detail: null, status: "done", source: "maria", created_at: "2026-10-15T10:00:00.000Z",
  });
  assert.deepEqual(mariaHistoryToActivities([]), []);
});
