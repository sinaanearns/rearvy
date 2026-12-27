"use client";

import { getCurrentUser, onAuthChange } from "@/lib/firebase/auth";
import { getMeetingBridge } from "./meeting-bridge";
import type { MeetingStatus, MeetingSummary, MeetingTurn } from "./meeting-model";
import type { MeetingListItem, MeetingRecord } from "./meeting-store";

const AUTH_WAIT_MS = 5_000;

export const NOTES_ON_DEVICE_ONLY = "Notes are kept on this device only.";

/** True when this window can reach the on-device notes (the Rearvy desktop app). */
export function hasLocalNotes() {
  return Boolean(getMeetingBridge()?.store);
}

function currentUserId(): Promise<string> {
  const user = getCurrentUser();
  if (user) return Promise.resolve(user.uid);
  return new Promise((resolve, reject) => {
    let unsubscribe: (() => void) | null = null;
    const timer = setTimeout(() => {
      unsubscribe?.();
      reject(new Error("Sign in to see your meetings."));
    }, AUTH_WAIT_MS);
    unsubscribe = onAuthChange((next) => {
      if (!next) return;
      clearTimeout(timer);
      unsubscribe?.();
      resolve(next.uid);
    });
  });
}

async function call<T>(op: string, extra: { id?: string; data?: unknown } = {}): Promise<T> {
  const store = getMeetingBridge()?.store;
  if (!store) throw new Error("Meeting notes are kept on your computer. Open the Rearvy desktop app to see them.");
  const userId = await currentUserId();
  return (await store({ op, userId, ...extra })) as T;
}

export const localMeetings = {
  create: (data: { title: string; sourceApp: string | null }) => call<MeetingRecord>("create", { data }),
  get: (id: string) => call<MeetingRecord | null>("get", { id }),
  list: () => call<MeetingListItem[]>("list"),
  update: (
    id: string,
    data: { title?: string; status?: MeetingStatus; turns?: MeetingTurn[]; summary?: MeetingSummary | null }
  ) => call<MeetingRecord>("update", { id, data }),
  remove: (id: string) => call<boolean>("remove", { id }),
};
