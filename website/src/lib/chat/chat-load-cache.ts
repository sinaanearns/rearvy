import { chatApi } from "@/lib/chat/chat-api";
import type { UIMessage } from "ai";

import { normalizeLoadedParts } from "@/lib/chat-route-handoff";
import { getIdToken } from "@/lib/firebase/auth";

/**
 * Loaded chats kept in memory so switching between chats in the sidebar is
 * instant: a chat you have opened (or just hovered) is shown at once and then
 * refreshed quietly. The cache lives only in this tab and is dropped on sign-out.
 */

export interface CachedChatData {
  id: string;
  project_id?: string;
  title?: string;
}

export interface CachedChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  parts: UIMessage["parts"];
  metadata?: UIMessage["metadata"];
}

export interface CachedChat {
  chat: CachedChatData;
  messages: CachedChatMessage[];
  fetchedAt: number;
}

export class ChatNotAvailableError extends Error {
  constructor() {
    super("Chat not found.");
    this.name = "ChatNotAvailableError";
  }
}

const MAX_CACHED_CHATS = 30;
const MAX_AGE = 5 * 60_000;
const MAX_CHARS = 4 * 1024 * 1024;
const sizes = new Map<string, number>();
function evict(id: string) {
  sizes.delete(id);
  cache.delete(id);
}
const cache = new Map<string, CachedChat>();
const inflight = new Map<string, Promise<CachedChat>>();
let cacheOwner: string | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseChat(value: unknown): CachedChatData | null {
  if (!isRecord(value) || typeof value.id !== "string") return null;
  return {
    id: value.id,
    ...(typeof value.project_id === "string" ? { project_id: value.project_id } : {}),
    ...(typeof value.title === "string" ? { title: value.title } : {}),
  };
}

function parseMessage(value: unknown): CachedChatMessage | null {
  if (!isRecord(value) || typeof value.id !== "string") return null;
  if (value.role !== "user" && value.role !== "assistant") return null;
  const content = typeof value.content === "string" ? value.content : "";
  const stored = Array.isArray(value.parts) ? (value.parts as UIMessage["parts"]) : [];
  const normalized = stored.length > 0 ? normalizeLoadedParts(stored) : [];
  const fallback = content.trim();
  const parts = normalized.length > 0 ? normalized : fallback ? [{ type: "text" as const, text: fallback }] : [];
  if (parts.length === 0) return null;
  return {
    id: value.id,
    role: value.role,
    content,
    parts,
    ...(isRecord(value.metadata) ? { metadata: value.metadata as UIMessage["metadata"] } : {}),
  };
}

/** Drops everything when a different person signs in, so chats never cross accounts. */
export function bindChatCacheToUser(userId: string | null): void {
  if (cacheOwner === userId) return;
  cache.clear();
  sizes.clear();
  inflight.clear();
  cacheOwner = userId;
}

/** What is already known about a chat, without any network. */
export function peekChat(chatId: string): CachedChat | null {
  const item = cache.get(chatId);
  if (!item) return null;
  if (Date.now() - item.fetchedAt >= MAX_AGE) {
    evict(chatId);
    return null;
  }
  cache.delete(chatId);
  cache.set(chatId, item);
  return item;
}

/** Forgets a chat, for example after it was deleted. */
export function forgetChat(chatId: string): void {
  evict(chatId);
  inflight.delete(chatId);
}

function remember(chatId: string, entry: CachedChat): void {
  evict(chatId);
  let size = JSON.stringify(entry.chat).length;
  for (const message of entry.messages) {
    if (message.parts.some(part => part.type === "file" && part.url?.startsWith("data:"))) return;
    size += JSON.stringify(message).length;
    if (size > MAX_CHARS / 2) return;
  }
  sizes.set(chatId, size);
  cache.set(chatId, entry);
  let total = Array.from(sizes.values()).reduce((sum, n) => sum + n, 0);
  while (cache.size > MAX_CACHED_CHATS || total > MAX_CHARS) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    total -= sizes.get(oldest) ?? 0;
    evict(oldest);
  }
}

/** Loads a chat from the server (one request at a time per chat) and remembers it. */
export function fetchChat(chatId: string): Promise<CachedChat> {
  const existing = inflight.get(chatId);
  if (existing) return existing;

  const owner = cacheOwner;
  const current = () => owner === cacheOwner && inflight.get(chatId) === request;
  const request: Promise<CachedChat> = (async () => {
    const token = await getIdToken();
    if (!current()) throw new ChatNotAvailableError();
    if (!token) throw new Error("Missing auth token");
    const response = await fetch(chatApi(`/api/dashboard/chats/${encodeURIComponent(chatId)}`), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (response.status === 404 || response.status === 403) {
      if (current()) evict(chatId);
      throw new ChatNotAvailableError();
    }
    if (!response.ok) throw new Error("Failed to fetch chat");
    const payload = (await response.json().catch(() => null)) as unknown;
    const chat = isRecord(payload) ? parseChat(payload.chat) : null;
    if (!chat) throw new Error("Chat response did not include a valid chat");
    const messages =
      isRecord(payload) && Array.isArray(payload.messages)
        ? payload.messages.map(parseMessage).filter((message): message is CachedChatMessage => Boolean(message))
        : [];
    const entry: CachedChat = { chat, messages, fetchedAt: Date.now() };
    // A different person may have signed in while this was loading.
    if (!current()) throw new ChatNotAvailableError();
    remember(chatId, entry);
    return entry;
  })().finally(() => {
    if (current()) inflight.delete(chatId);
  });

  inflight.set(chatId, request);
  return request;
}

/** Warms the cache for a chat the person is about to open (hover or focus). Never throws. */
export function prefetchChat(chatId: string): void {
  const known = cache.get(chatId);
  if (known && Date.now() - known.fetchedAt < 15_000) return;
  void fetchChat(chatId).catch(() => undefined);
}
