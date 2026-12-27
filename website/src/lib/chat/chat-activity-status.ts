import type { ChatStatus } from "ai";

export type ChatActivityStatus = "working" | "failed" | "finished";

type ChatActivityListener = () => void;

const activityStatuses = new Map<string, ChatActivityStatus>();
const activityListeners = new Map<string, Set<ChatActivityListener>>();

function normalizeChatId(chatId: string) {
  return chatId.trim();
}

export function transitionChatActivityStatus(
  currentStatus: ChatActivityStatus | null,
  chatStatus: ChatStatus
): ChatActivityStatus | null {
  if (chatStatus === "submitted" || chatStatus === "streaming") {
    return "working";
  }

  if (chatStatus === "error") {
    return "failed";
  }

  if (currentStatus === "working") {
    return "finished";
  }

  return currentStatus;
}

/**
 * Keeps the last observed AI run result for each chat in the current app
 * session. A per-chat subscription avoids one global browser listener per row.
 */
export function getChatActivityStatus(chatId: string): ChatActivityStatus | null {
  const normalizedChatId = normalizeChatId(chatId);
  return normalizedChatId ? activityStatuses.get(normalizedChatId) ?? null : null;
}

export function setChatActivityStatus(
  chatId: string,
  status: ChatActivityStatus | null
) {
  const normalizedChatId = normalizeChatId(chatId);
  if (!normalizedChatId || getChatActivityStatus(normalizedChatId) === status) {
    return;
  }

  if (status) {
    activityStatuses.set(normalizedChatId, status);
  } else {
    activityStatuses.delete(normalizedChatId);
  }

  activityListeners.get(normalizedChatId)?.forEach((listener) => listener());
}

export function subscribeToChatActivityStatus(
  chatId: string,
  listener: ChatActivityListener
) {
  const normalizedChatId = normalizeChatId(chatId);
  if (!normalizedChatId) {
    return () => undefined;
  }

  const listeners = activityListeners.get(normalizedChatId) ?? new Set<ChatActivityListener>();
  listeners.add(listener);
  activityListeners.set(normalizedChatId, listeners);

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      activityListeners.delete(normalizedChatId);
    }
  };
}
