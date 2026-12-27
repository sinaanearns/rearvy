import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_QUEUED_MESSAGES,
  canSendNextQueued,
  enqueueMessage,
  queuedLabel,
  removeQueuedMessage,
  type QueuedMessage,
} from "./message-queue";

const item = (id: string, text = id): QueuedMessage<{ mode: string }> => ({ id, text, attachments: [], options: { mode: "chat" } });

test("messages queue in order and the queue is bounded", () => {
  let queue: QueuedMessage<{ mode: string }>[] = [];
  for (let i = 0; i < MAX_QUEUED_MESSAGES; i++) queue = enqueueMessage(queue, item(`m${i}`))!;
  assert.deepEqual(queue.map((entry) => entry.id), ["m0", "m1", "m2", "m3", "m4"]);
  assert.equal(enqueueMessage(queue, item("extra")), null, "a full queue refuses, so the caller keeps the draft");
  assert.equal(queue.length, MAX_QUEUED_MESSAGES, "the original queue is not mutated");
});

test("removing a queued message keeps the others in order", () => {
  const queue = [item("a"), item("b"), item("c")];
  assert.deepEqual(removeQueuedMessage(queue, "b").map((entry) => entry.id), ["a", "c"]);
  assert.deepEqual(removeQueuedMessage(queue, "missing").map((entry) => entry.id), ["a", "b", "c"]);
});

test("the next queued message goes out only when nothing else is in flight", () => {
  const free = { queued: 2, replyInFlight: false, replyPending: false, uploading: false, retired: false };
  assert.equal(canSendNextQueued(free), true);
  assert.equal(canSendNextQueued({ ...free, queued: 0 }), false);
  assert.equal(canSendNextQueued({ ...free, replyInFlight: true }), false, "a reply is being written");
  assert.equal(canSendNextQueued({ ...free, replyPending: true }), false, "a reply is still on its way");
  assert.equal(canSendNextQueued({ ...free, uploading: true }), false);
  assert.equal(canSendNextQueued({ ...free, retired: true }), false, "a retired worker takes no new work");
});

test("the list label is the message, or the files when there is no text", () => {
  assert.equal(queuedLabel({ text: "  find   me\nclients ", attachments: [] }), "find me clients");
  assert.equal(queuedLabel({ text: "", attachments: [{}] }), "1 attached file");
  assert.equal(queuedLabel({ text: " ", attachments: [{}, {}] }), "2 attached files");
});
