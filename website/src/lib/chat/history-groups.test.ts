import assert from "node:assert/strict";
import test from "node:test";

import { groupChatHistory } from "./history-groups";

const now = new Date(2026, 9, 13, 15, 0, 0); // local time, Oct 13 2026
const at = (daysAgo: number, hour = 10) => new Date(2026, 9, 13 - daysAgo, hour).toISOString();

const chats = [
  { id: "a", title: "Invoice follow-up", updated_at: at(0) },
  { id: "b", title: "Hiring plan", updated_at: at(0, 9) },
  { id: "c", title: "Pricing page", updated_at: at(1) },
  { id: "d", title: "Old idea", updated_at: at(40) },
  { id: "e", title: null, updated_at: null },
];

test("chats are grouped newest first under Today, Yesterday and older dates", () => {
  const groups = groupChatHistory(chats, "", now);
  assert.deepEqual(groups.map((group) => group.label).slice(0, 2), ["Today", "Yesterday"]);
  assert.deepEqual(groups[0].chats.map((chat) => chat.id), ["a", "b"]);
  assert.equal(groups[groups.length - 1].label, "Older", "chats with no date go last");
});

test("search matches titles case-insensitively and untitled chats by their placeholder", () => {
  assert.deepEqual(groupChatHistory(chats, "HIRING", now).flatMap((group) => group.chats.map((chat) => chat.id)), ["b"]);
  assert.deepEqual(groupChatHistory(chats, "untitled", now).flatMap((group) => group.chats.map((chat) => chat.id)), ["e"]);
  assert.deepEqual(groupChatHistory(chats, "zzz", now), []);
});
