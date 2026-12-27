import "server-only";

import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import { listClipJobs } from "@/lib/clips/job-store";

const log = createServerLogger("MediaLibrary");

export type LibraryMediaKind = "image" | "video";

/**
 * Where the item came from, which is what the Library filters on:
 * `sent` — the user attached it to a chat
 * `generated` — Rearvy produced it in a reply
 * `clip` — Clip Studio rendered it from a longer video
 */
export type LibraryMediaSource = "sent" | "generated" | "clip";

export interface LibraryMediaItem {
  id: string;
  kind: LibraryMediaKind;
  source: LibraryMediaSource;
  url: string;
  thumbnailUrl?: string;
  title: string;
  mediaType?: string;
  chatId?: string | null;
  chatTitle?: string | null;
  createdAt: string;
  /** Clip-only enrichment. */
  clipJobId?: string;
  viralityScore?: number;
  durationSeconds?: number;
  sourceUrl?: string;
}

/** Firestore `in` filters cap at 30 values, and scanning everything is wasteful. */
const MAX_CHATS_SCANNED = 30;
const MAX_MESSAGES_SCANNED = 200;

/**
 * Each call costs up to MAX_CHATS_SCANNED + MAX_MESSAGES_SCANNED document reads,
 * which is enough to exhaust a Firestore daily quota if the page refetches on a
 * timer. A short cache keeps repeat loads free without making the Library stale.
 */
const CACHE_TTL_MS = 60_000;

type CacheEntry = { items: LibraryMediaItem[]; expiresAt: number };

const globalCache = globalThis as unknown as {
  __rearvyMediaCache?: Map<string, CacheEntry>;
};

function mediaCache(): Map<string, CacheEntry> {
  if (!globalCache.__rearvyMediaCache) {
    globalCache.__rearvyMediaCache = new Map();
  }
  return globalCache.__rearvyMediaCache;
}

export function invalidateLibraryMediaCache(userId: string): void {
  mediaCache().delete(userId);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function classifyMediaType(mediaType: string | undefined): LibraryMediaKind | null {
  if (!mediaType) return null;
  const normalized = mediaType.toLowerCase();
  if (normalized.startsWith("image/")) return "image";
  if (normalized.startsWith("video/")) return "video";
  return null;
}

/** Fall back to the file extension when a part carries no media type. */
function classifyByExtension(url: string): LibraryMediaKind | null {
  const clean = url.split("?")[0].toLowerCase();
  if (/\.(png|jpe?g|gif|webp|avif|bmp|svg)$/.test(clean)) return "image";
  if (/\.(mp4|webm|mov|m4v|ogv)$/.test(clean)) return "video";
  return null;
}

function titleFromUrl(url: string, fallback: string): string {
  try {
    const path = url.startsWith("data:") ? "" : new URL(url, "http://x").pathname;
    const name = decodeURIComponent(path.split("/").filter(Boolean).pop() ?? "");
    return name || fallback;
  } catch {
    return fallback;
  }
}

function readUrl(part: Record<string, unknown>): string | null {
  for (const key of ["url", "data", "source", "image"]) {
    const value = part[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return null;
}

/**
 * Pulls every image and video out of one stored message's parts. Rearvy persists
 * attachments and generated media the same way — as `file` parts carrying a url —
 * so both are recovered here without a separate write path.
 */
function extractMessageMedia(params: {
  messageId: string;
  parts: unknown;
  role: string;
  chatId: string | null;
  chatTitle: string | null;
  createdAt: string;
}): LibraryMediaItem[] {
  const { messageId, parts, role, chatId, chatTitle, createdAt } = params;
  if (!Array.isArray(parts)) {
    return [];
  }

  const items: LibraryMediaItem[] = [];

  parts.forEach((rawPart, index) => {
    if (!isRecord(rawPart)) return;

    const type = typeof rawPart.type === "string" ? rawPart.type : "";
    if (type !== "file" && type !== "image") return;

    const url = readUrl(rawPart);
    if (!url) return;

    // Base64 payloads would blow up the response; only referenced media is listed.
    if (url.startsWith("data:")) return;

    const mediaType =
      typeof rawPart.mediaType === "string" ? rawPart.mediaType : undefined;
    const kind =
      classifyMediaType(mediaType) ??
      classifyByExtension(url) ??
      (type === "image" ? "image" : null);
    if (!kind) return;

    const filename =
      typeof rawPart.filename === "string" && rawPart.filename.trim()
        ? rawPart.filename.trim()
        : null;

    items.push({
      id: `${messageId}-${index}`,
      kind,
      source: role === "user" ? "sent" : "generated",
      url,
      title: filename || titleFromUrl(url, kind === "image" ? "Image" : "Video"),
      mediaType,
      chatId,
      chatTitle,
      createdAt,
    });
  });

  return items;
}

async function loadChatMedia(userId: string): Promise<LibraryMediaItem[]> {
  const chatsSnapshot = await adminDb
    .collection(COLLECTIONS.CHATS)
    .where("user_id", "==", userId)
    .limit(MAX_CHATS_SCANNED)
    .get();

  if (chatsSnapshot.empty) {
    return [];
  }

  const chatTitles = new Map<string, string>();
  for (const doc of chatsSnapshot.docs) {
    const data = doc.data();
    chatTitles.set(
      doc.id,
      typeof data.title === "string" && data.title.trim() ? data.title.trim() : "Untitled chat"
    );
  }

  const chatIds = [...chatTitles.keys()];

  // `in` accepts at most 30 values, which MAX_CHATS_SCANNED already respects.
  const base = adminDb
    .collection(COLLECTIONS.MESSAGES)
    .where("chat_id", "in", chatIds);

  // Ordering needs a composite index (chat_id, created_at). Without it the limit
  // would return an arbitrary slice rather than the newest media, so try the
  // ordered query first and degrade to unordered if the index is not deployed.
  let messagesSnapshot;
  try {
    messagesSnapshot = await base
      .orderBy("created_at", "desc")
      .limit(MAX_MESSAGES_SCANNED)
      .get();
  } catch (error) {
    const code = (error as { code?: number | string })?.code;
    // 9 = FAILED_PRECONDITION, which is what a missing composite index returns.
    if (code !== 9 && code !== "failed-precondition") {
      throw error;
    }

    log.warn(
      "messages(chat_id, created_at) index missing — falling back to an unordered scan. Deploy firestore.indexes.json to fix ordering."
    );
    messagesSnapshot = await base.limit(MAX_MESSAGES_SCANNED).get();
  }

  const items: LibraryMediaItem[] = [];

  for (const doc of messagesSnapshot.docs) {
    const data = doc.data();
    const chatId = typeof data.chat_id === "string" ? data.chat_id : null;

    items.push(
      ...extractMessageMedia({
        messageId: doc.id,
        parts: data.parts,
        role: typeof data.role === "string" ? data.role : "assistant",
        chatId,
        chatTitle: chatId ? (chatTitles.get(chatId) ?? null) : null,
        createdAt:
          typeof data.created_at === "string" ? data.created_at : new Date(0).toISOString(),
      })
    );
  }

  return items;
}

async function loadClipMedia(userId: string): Promise<LibraryMediaItem[]> {
  const jobs = await listClipJobs({ userId, limit: 100 });
  const items: LibraryMediaItem[] = [];

  for (const job of jobs) {
    for (const clip of job.clips) {
      if (!clip.videoUrl) continue;

      items.push({
        id: clip.id,
        kind: "video",
        source: "clip",
        url: clip.videoUrl,
        thumbnailUrl: clip.thumbnailUrl,
        title: clip.title,
        mediaType: "video/mp4",
        chatId: job.chatId ?? null,
        chatTitle: job.source.title ?? null,
        createdAt: job.completedAt || job.createdAt,
        clipJobId: job.id,
        viralityScore: clip.viralityScore,
        durationSeconds: clip.duration,
        sourceUrl: job.source.url,
      });
    }
  }

  return items;
}

/**
 * Every image and video the user has in Rearvy — attached to a chat, produced by
 * Rearvy in a reply, or rendered by Clip Studio — newest first.
 *
 * Derived from existing records rather than a separate index, so media that
 * predates the Library still shows up.
 */
export async function listLibraryMedia(params: {
  userId: string;
  limit?: number;
  refresh?: boolean;
}): Promise<LibraryMediaItem[]> {
  const { userId, limit = 200, refresh = false } = params;

  const cache = mediaCache();
  if (!refresh) {
    const cached = cache.get(userId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.items.slice(0, limit);
    }
  }

  const [clipItems, chatItems] = await Promise.all([
    loadClipMedia(userId).catch((error) => {
      log.error("Failed to load clip media", error);
      return [] as LibraryMediaItem[];
    }),
    loadChatMedia(userId).catch((error) => {
      log.error("Failed to load chat media", error);
      return [] as LibraryMediaItem[];
    }),
  ]);

  const seen = new Set<string>();
  const items = [...clipItems, ...chatItems]
    .filter((item) => {
      // The same asset can appear both as a clip and as a chat file part.
      if (seen.has(item.url)) return false;
      seen.add(item.url);
      return true;
    })
    .sort(
      (left, right) =>
        new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()
    );

  cache.set(userId, { items, expiresAt: Date.now() + CACHE_TTL_MS });

  return items.slice(0, limit);
}
