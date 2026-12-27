import assert from "node:assert/strict";
import test from "node:test";

import { SYSTEM_CHAT_TYPE_MARIA, isLegacySystemChat } from "./system-chats";

test("Maria's conversations are system chats, so they stay out of the chat list and History", () => {
  assert.equal(isLegacySystemChat({ system_chat_type: SYSTEM_CHAT_TYPE_MARIA, title: "Remind me at 5" }), true);
});

test("ordinary chats stay visible", () => {
  assert.equal(isLegacySystemChat({ title: "Pricing page" }), false);
  assert.equal(isLegacySystemChat({ system_chat_type: null, title: null }), false);
});
