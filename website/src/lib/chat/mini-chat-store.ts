import { useSyncExternalStore } from "react";

/** Which chat is open in the small floating chat window, if any. Lives in this tab only. */
export interface MiniChatTarget {
  chatId: string;
  title: string;
}

let current: MiniChatTarget | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function openMiniChat(target: MiniChatTarget): void {
  current = target;
  emit();
}

export function closeMiniChat(): void {
  if (current === null) return;
  current = null;
  emit();
}

export function useMiniChat(): MiniChatTarget | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => current,
    () => null
  );
}
