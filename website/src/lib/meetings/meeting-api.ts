"use client";

import { getIdToken } from "@/lib/firebase/auth";

/** Authenticated JSON request to the meetings API. Throws the server's message on failure. */
export async function meetingsFetch(path: string, init: RequestInit = {}) {
  const token = await getIdToken();
  if (!token) throw new Error("Sign in to see your meetings.");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(path, { ...init, headers, cache: "no-store" });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof payload.error === "string" ? payload.error : `Request failed (${response.status}).`);
  }
  return payload;
}
