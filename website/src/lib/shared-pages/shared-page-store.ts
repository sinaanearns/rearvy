import { randomBytes } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import {
  parseSharedPageContent,
  SharedPageError,
  type SharedPageContent,
  type SharedPageVisibility,
} from "./shared-page-model";

/**
 * Who may see a page.
 *
 * A page starts private: only its owner, signed in, can open it. Sharing it is
 * the owner's decision and never a worker's: it turns the link on for a fixed
 * time (30 days), after which it is private again until they renew it. The token
 * is 128 random bits, so it cannot be guessed, and a page nobody may see looks
 * exactly like a page that does not exist.
 */

export const SHARE_LINK_DAYS = 30;
export const MAX_PAGES_PER_OWNER = 200;
const TOKEN = /^[A-Za-z0-9_-]{22}$/;

export type StoredSharedPage = {
  token: string;
  title: string;
  content: SharedPageContent;
  visibility: SharedPageVisibility;
  shared_until: string | null;
  created_at: string;
  updated_at: string;
};

export type SharedPageSummary = Omit<StoredSharedPage, "content"> & { shared: boolean };

function iso(value?: string) {
  const date = value ? new Date(value) : new Date();
  if (!Number.isFinite(date.getTime())) throw new RangeError("Page timestamp is invalid.");
  return date.toISOString();
}

export function isSharedPageToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN.test(value);
}

function isLinkLive(data: { visibility?: unknown; shared_until?: unknown }, now: string) {
  return (
    data.visibility === "link" &&
    typeof data.shared_until === "string" &&
    data.shared_until > now
  );
}

function toPage(token: string, data: Record<string, unknown> | undefined): (StoredSharedPage & { user_id: string }) | null {
  if (
    !data ||
    typeof data.user_id !== "string" ||
    typeof data.title !== "string" ||
    typeof data.created_at !== "string" ||
    typeof data.content !== "object" ||
    !data.content
  ) {
    return null;
  }
  try {
    // Re-validated on every read: a damaged record is a missing page, never a half-rendered one.
    const content = parseSharedPageContent(data.content);
    return {
      token,
      user_id: data.user_id,
      title: data.title,
      content,
      visibility: data.visibility === "link" ? "link" : "private",
      shared_until: typeof data.shared_until === "string" ? data.shared_until : null,
      created_at: data.created_at,
      updated_at: typeof data.updated_at === "string" ? data.updated_at : data.created_at,
    };
  } catch {
    return null;
  }
}

/** Saves a new page, private to its owner. Returns the token that opens it. */
export async function createSharedPage(
  db: Firestore,
  userId: string,
  input: unknown,
  now?: string
): Promise<StoredSharedPage> {
  const content = parseSharedPageContent(input);
  const stamp = iso(now);
  const count = (
    await db.collection(COLLECTIONS.SHARED_PAGES).where("user_id", "==", userId).limit(MAX_PAGES_PER_OWNER + 1).get()
  ).size;
  if (count >= MAX_PAGES_PER_OWNER) {
    throw new SharedPageError("You have reached the limit of saved pages. Delete one first.", 409);
  }
  const token = randomBytes(16).toString("base64url");
  const document = {
    user_id: userId,
    title: content.title,
    content,
    visibility: "private" as const,
    shared_until: null,
    created_at: stamp,
    updated_at: stamp,
  };
  await db.collection(COLLECTIONS.SHARED_PAGES).doc(token).set(document);
  const { user_id: _owner, ...page } = toPage(token, document)!;
  return page;
}

export async function listSharedPages(db: Firestore, userId: string, now?: string): Promise<SharedPageSummary[]> {
  const stamp = iso(now);
  const snapshot = await db
    .collection(COLLECTIONS.SHARED_PAGES)
    .where("user_id", "==", userId)
    .limit(MAX_PAGES_PER_OWNER)
    .get();
  return snapshot.docs
    .flatMap((entry) => {
      const page = toPage(entry.id, entry.data());
      if (!page || page.user_id !== userId) return [];
      const { content: _content, user_id: _owner, ...summary } = page;
      return [{ ...summary, shared: isLinkLive(page, stamp) }];
    })
    .sort((left, right) => right.created_at.localeCompare(left.created_at));
}

/**
 * The page, if this viewer may see it: its owner always, anyone else only while
 * the owner's share link is live. Anything else is reported as "not found".
 */
export async function getSharedPageForViewer(
  db: Firestore,
  token: unknown,
  viewerUserId: string | null,
  now?: string
): Promise<{ page: StoredSharedPage; isOwner: boolean; shared: boolean } | null> {
  if (!isSharedPageToken(token)) return null;
  const snapshot = await db.collection(COLLECTIONS.SHARED_PAGES).doc(token).get();
  const page = toPage(token, snapshot.data());
  if (!page) return null;
  const isOwner = viewerUserId !== null && page.user_id === viewerUserId;
  const shared = isLinkLive(page, iso(now));
  if (!isOwner && !shared) return null;
  const { user_id: _owner, ...visible } = page;
  return { page: visible, isOwner, shared };
}

/** Turns the share link on (for 30 days from now) or off. Owner only. */
export async function setSharedPageVisibility(
  db: Firestore,
  userId: string,
  token: unknown,
  visibility: SharedPageVisibility,
  now?: string
) {
  if (!isSharedPageToken(token)) throw new SharedPageError("Page not found.", 404);
  const stamp = iso(now);
  const reference = db.collection(COLLECTIONS.SHARED_PAGES).doc(token);
  const page = toPage(token, (await reference.get()).data());
  if (!page || page.user_id !== userId) throw new SharedPageError("Page not found.", 404);
  const sharedUntil =
    visibility === "link"
      ? new Date(new Date(stamp).getTime() + SHARE_LINK_DAYS * 86_400_000).toISOString()
      : null;
  await reference.set({ visibility, shared_until: sharedUntil, updated_at: stamp }, { merge: true });
  return { visibility, shared_until: sharedUntil };
}

export async function deleteSharedPage(db: Firestore, userId: string, token: unknown) {
  if (!isSharedPageToken(token)) throw new SharedPageError("Page not found.", 404);
  const reference = db.collection(COLLECTIONS.SHARED_PAGES).doc(token);
  const page = toPage(token, (await reference.get()).data());
  if (!page || page.user_id !== userId) throw new SharedPageError("Page not found.", 404);
  await reference.delete();
}
