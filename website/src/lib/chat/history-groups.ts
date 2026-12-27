export interface HistoryChat {
  id: string;
  title: string | null;
  updated_at: string | null;
}

export interface HistoryGroup<T extends HistoryChat = HistoryChat> {
  label: string;
  chats: T[];
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function labelFor(updatedAt: Date, now: Date): string {
  const days = Math.round((startOfDay(now) - startOfDay(updatedAt)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return updatedAt.toLocaleDateString(undefined, { weekday: "long" });
  const sameYear = updatedAt.getFullYear() === now.getFullYear();
  return updatedAt.toLocaleDateString(undefined, sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}

/** Chats matching the search text, newest first, grouped under Today, Yesterday, a weekday, then a date. */
export function groupChatHistory<T extends HistoryChat>(chats: readonly T[], search: string, now: Date = new Date()): HistoryGroup<T>[] {
  const needle = search.trim().toLowerCase();
  const matching = chats
    .filter((chat) => !needle || (chat.title ?? "Untitled chat").toLowerCase().includes(needle))
    .map((chat) => ({ chat, time: chat.updated_at ? Date.parse(chat.updated_at) : 0 }))
    .sort((a, b) => b.time - a.time);

  const groups: HistoryGroup<T>[] = [];
  for (const { chat, time } of matching) {
    const label = time > 0 ? labelFor(new Date(time), now) : "Older";
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.chats.push(chat);
    else groups.push({ label, chats: [chat] });
  }
  return groups;
}
