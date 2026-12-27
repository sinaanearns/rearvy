"use client";

import { getIdToken } from "@/lib/firebase/auth";
import { parseCopilotCards, type CopilotCard } from "./meeting-copilot";
import type { MeetingTurn } from "./meeting-model";

/** Asks the server whether anything is worth whispering for the latest turns. */
export async function fetchCopilotCards(turns: MeetingTurn[], alreadyShown: string[]): Promise<CopilotCard[]> {
  const token = await getIdToken();
  if (!token) return [];
  const response = await fetch("/api/meetings/copilot", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ turns, alreadyShown }),
    cache: "no-store",
  });
  if (!response.ok) return [];
  const payload = (await response.json().catch(() => ({}))) as { cards?: unknown };
  // The server already validated; re-parse so a bad reply can never reach the overlay.
  return parseCopilotCards(JSON.stringify({ cards: payload.cards ?? [] }), turns[turns.length - 1]?.order ?? 0);
}
