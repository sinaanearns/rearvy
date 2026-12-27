"use client";

import { getIdToken } from "@/lib/firebase/auth";

/** Authenticated JSON call to the automations API; throws the server's own message on failure. */
export async function automationsApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getIdToken();
  if (!token) throw new Error("Sign in to manage automations.");
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (init.body) headers["Content-Type"] = "application/json";
  if (typeof window !== "undefined" && window.electron) headers["x-rearvy-desktop"] = "1";
  const response = await fetch(path, { ...init, headers });
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok) throw new Error(body?.error || "Something went wrong. Try again.");
  return body as T;
}

export function formatRunTime(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function chatHref(prompt: string) {
  return `/chat/new?fresh=${Date.now()}&prompt=${encodeURIComponent(prompt)}`;
}
