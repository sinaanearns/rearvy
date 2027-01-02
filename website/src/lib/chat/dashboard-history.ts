import "server-only";
import { Filter } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase/admin";
import { isLegacySystemChat } from "./system-chats";
import { isFirestoreQuotaError } from "@/lib/assistant-alerts-resilience";

type DashboardChatRecord = Record<string, unknown> & {
  id: string;
  is_archived?: boolean;
  is_pinned?: boolean;
  is_group?: boolean;
  user_id?: unknown;
  project_id?: unknown;
  title?: unknown;
  system_chat_type?: unknown;
  updated_at?: unknown;
};

type DashboardChatSummary = {
  id: string;
  user_id?: string;
  is_owner: boolean;
  project_id: string | null;
  title: string;
  updated_at: string | null;
  is_pinned: boolean;
  is_group: boolean;
};

function getTimestamp(value: unknown) {
  if (value && typeof value === "object") {
    const timestampValue = value as {
      toDate?: () => Date;
      _seconds?: unknown;
      _nanoseconds?: unknown;
      seconds?: unknown;
      nanoseconds?: unknown;
    };

    if (typeof timestampValue.toDate === "function") {
      try {
        const date = timestampValue.toDate();
        const time = date instanceof Date ? date.getTime() : Number.NaN;
        if (Number.isFinite(time)) {
          return time;
        }
      } catch {
        // Fall through to other timestamp shapes.
      }
    }

    const seconds =
      typeof timestampValue._seconds === "number"
        ? timestampValue._seconds
        : typeof timestampValue.seconds === "number"
          ? timestampValue.seconds
          : null;
    const nanoseconds =
      typeof timestampValue._nanoseconds === "number"
        ? timestampValue._nanoseconds
        : typeof timestampValue.nanoseconds === "number"
          ? timestampValue.nanoseconds
          : 0;

    if (seconds !== null) {
      return seconds * 1000 + Math.floor(nanoseconds / 1_000_000);
    }
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" || value instanceof Date) {
    const timestamp = new Date(value).getTime();
    return Number.isFinite(timestamp) ? timestamp : 0;
  }

  return 0;
}

function toIsoTimestamp(value: unknown) {
  if (typeof value === "string") {
    return value;
  }

  const timestamp = getTimestamp(value);
  return timestamp > 0 ? new Date(timestamp).toISOString() : null;
}

function toDashboardChatSummary(
  chat: DashboardChatRecord,
  userId: string,
): DashboardChatSummary {
  const ownerId = typeof chat.user_id === "string" ? chat.user_id : undefined;

  return {
    id: chat.id,
    ...(ownerId ? { user_id: ownerId } : {}),
    is_owner: ownerId === userId,
    project_id: typeof chat.project_id === "string" ? chat.project_id : null,
    title:
      typeof chat.title === "string" && chat.title.trim()
        ? chat.title
        : "Untitled",
    updated_at: toIsoTimestamp(chat.updated_at),
    is_pinned: chat.is_pinned === true,
    is_group: chat.is_group === true,
  };
}

async function readHistory(userId: string) {
  const snapshot = await adminDb
    .collection("chats")
    .where(
      Filter.or(
        Filter.where("user_id", "==", userId),
        Filter.where("participant_ids", "array-contains", userId),
      ),
    )
    .select(
      "user_id",
      "project_id",
      "title",
      "updated_at",
      "is_pinned",
      "is_group",
      "is_archived",
      "system_chat_type",
    )
    .get();
  return snapshot.docs
    .map((doc): DashboardChatRecord => ({ ...doc.data(), id: doc.id }))
    .filter((chat) => chat.is_archived !== true && !isLegacySystemChat(chat))
    .sort((a, b) => {
      const pinnedDelta =
        Number(Boolean(b.is_pinned)) - Number(Boolean(a.is_pinned));
      if (pinnedDelta !== 0) {
        return pinnedDelta;
      }

      return getTimestamp(b.updated_at) - getTimestamp(a.updated_at);
    })
    .map((chat) => toDashboardChatSummary(chat, userId));
}

// Both App Router handlers run in separate bundles. Share only projected summaries,
// keyed by verified UID. Individual chat access is always checked separately.
type Entry = {
  pending?: Promise<DashboardChatSummary[]>;
  summaries?: DashboardChatSummary[];
  until: number;
};
const runtime = globalThis as typeof globalThis & {
  rearvyDashboardHistory?: { entries: Map<string, Entry>; retryAfter: number };
};
const cache = (runtime.rearvyDashboardHistory ??= {
  entries: new Map<string, Entry>(),
  retryAfter: 0,
});
export function dashboardHistory(userId: string, refresh = false) {
  const now = Date.now();
  const entry = cache.entries.get(userId);
  if (entry?.pending) return entry.pending;
  if (!refresh && entry?.summaries && now < entry.until)
    return Promise.resolve(entry.summaries);
  if (now < cache.retryAfter)
    throw new Error("Chat history temporarily unavailable");
  if (cache.entries.size >= 128)
    cache.entries.delete(cache.entries.keys().next().value!);
  const next: Entry = { until: 0 };
  next.pending = readHistory(userId)
    .then((summaries) => {
      next.until = Date.now() + 120000;
      next.summaries = summaries;
      return summaries;
    })
    .catch((error) => {
      if (isFirestoreQuotaError(error)) cache.retryAfter = Date.now() + 300000;
      if (cache.entries.get(userId) === next) cache.entries.delete(userId);
      throw error;
    })
    .finally(() => {
      delete next.pending;
    });
  cache.entries.set(userId, next);
  return next.pending;
}
