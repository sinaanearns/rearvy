import type { ChatAttachment } from "@/lib/chat/attachments";

/**
 * Messages typed while a reply is still being written. They wait in order and
 * go out one at a time once the worker is free, each with the options it was
 * written under. Pure, so the rules are covered by tests rather than by the UI.
 */
export const MAX_QUEUED_MESSAGES = 5;

export type QueuedMessage<Options> = {
  id: string;
  text: string;
  attachments: ChatAttachment[];
  options: Options;
};

/** The queue with `item` added, or null when it is full (the caller keeps the draft and says so). */
export function enqueueMessage<T>(queue: readonly T[], item: T): T[] | null {
  return queue.length >= MAX_QUEUED_MESSAGES ? null : [...queue, item];
}

export function removeQueuedMessage<T extends { id: string }>(queue: readonly T[], id: string): T[] {
  return queue.filter((item) => item.id !== id);
}

/** True when the oldest queued message may go out now: nothing in flight, nothing uploading, worker still active. */
export function canSendNextQueued(state: {
  queued: number;
  replyInFlight: boolean;
  replyPending: boolean;
  uploading: boolean;
  retired: boolean;
}): boolean {
  return state.queued > 0 && !state.replyInFlight && !state.replyPending && !state.uploading && !state.retired;
}

/** A one-line label for a queued message in the list. */
export function queuedLabel(item: { text: string; attachments: readonly unknown[] }): string {
  const text = item.text.replace(/\s+/g, " ").trim();
  if (text) return text;
  return item.attachments.length === 1 ? "1 attached file" : `${item.attachments.length} attached files`;
}
