import test from "node:test";
import assert from "node:assert/strict";

import {
  CHAT_AUTO_SCROLL_THRESHOLD_PX,
  ChatScrollFollowController,
  isChatViewportNearBottom,
} from "./scroll-follow.ts";

test("chat viewport remains in follow mode at or near the bottom", () => {
  assert.equal(
    isChatViewportNearBottom({
      scrollHeight: 1_500,
      clientHeight: 500,
      scrollTop: 1_000 - CHAT_AUTO_SCROLL_THRESHOLD_PX,
    }),
    true
  );
});

test("manual viewport movement pauses follow during streamed output", () => {
  const controller = new ChatScrollFollowController();

  assert.equal(controller.shouldFollowOutput(), true);

  controller.observeViewport({
    scrollHeight: 2_000,
    clientHeight: 600,
    scrollTop: 700,
  });

  assert.equal(controller.shouldFollowOutput(), false);
});

test("returning to the bottom resumes streamed output follow", () => {
  const controller = new ChatScrollFollowController();
  controller.pause();

  controller.observeViewport({
    scrollHeight: 2_000,
    clientHeight: 600,
    scrollTop: 1_400,
  });

  assert.equal(controller.shouldFollowOutput(), true);
});

test("sending a message can explicitly resume follow mode", () => {
  const controller = new ChatScrollFollowController();
  controller.pause();
  controller.resume();

  assert.equal(controller.shouldFollowOutput(), true);
});
