import assert from "node:assert/strict";
import test from "node:test";

import {
  getChatActivityStatus,
  setChatActivityStatus,
  subscribeToChatActivityStatus,
  transitionChatActivityStatus,
} from "./chat-activity-status";

test("maps AI SDK request states to working, failed, and finished", () => {
  assert.equal(transitionChatActivityStatus(null, "ready"), null);
  assert.equal(transitionChatActivityStatus(null, "submitted"), "working");
  assert.equal(transitionChatActivityStatus("working", "streaming"), "working");
  assert.equal(transitionChatActivityStatus("working", "ready"), "finished");
  assert.equal(transitionChatActivityStatus("working", "error"), "failed");
  assert.equal(transitionChatActivityStatus("failed", "ready"), "failed");
  assert.equal(transitionChatActivityStatus("failed", "submitted"), "working");
  assert.equal(transitionChatActivityStatus("finished", "ready"), "finished");
});
test("notifies only the subscribers for the chat whose status changed", () => {
  const firstChatId = "activity-test-first";
  const secondChatId = "activity-test-second";
  let firstNotifications = 0;
  let secondNotifications = 0;

  const unsubscribeFirst = subscribeToChatActivityStatus(firstChatId, () => {
    firstNotifications += 1;
  });
  const unsubscribeSecond = subscribeToChatActivityStatus(secondChatId, () => {
    secondNotifications += 1;
  });

  setChatActivityStatus(firstChatId, "working");
  setChatActivityStatus(firstChatId, "working");
  setChatActivityStatus(firstChatId, "finished");

  assert.equal(getChatActivityStatus(firstChatId), "finished");
  assert.equal(getChatActivityStatus(secondChatId), null);
  assert.equal(firstNotifications, 2);
  assert.equal(secondNotifications, 0);

  unsubscribeFirst();
  unsubscribeSecond();
  setChatActivityStatus(firstChatId, null);
  assert.equal(getChatActivityStatus(firstChatId), null);
});

test("clearing chat status removes the finished/active indicator", () => {
  const chatId = "test-chat-opened";
  setChatActivityStatus(chatId, "finished");
  assert.equal(getChatActivityStatus(chatId), "finished");

  // User opens/clicks the chat
  setChatActivityStatus(chatId, null);
  assert.equal(getChatActivityStatus(chatId), null);
});
