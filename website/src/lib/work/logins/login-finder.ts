import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";

/**
 * Looks for a login the owner has already written down somewhere Rearvy can see.
 *
 * It only runs after the owner chose "Check my credentials" for that site (the
 * caller checks), searches only their own saved memories and their own messages
 * to their workers, and looks only near a mention of the site. Whatever it
 * finds goes straight into the encrypted vault; the password is never returned
 * to the caller as text.
 *
 * Saved memories have passwords blanked when they are written (see
 * `redactSensitiveMemoryText`), so in practice a login turns up in something the
 * owner said to a worker. Files on the owner's computer are not searched here.
 */

export type LoginCandidate = {
  username: string;
  password: string;
  origin: "message" | "memory";
};

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const USERNAME_LABEL = /\b(?:user\s*name|username|user|login|log\s*in|handle|id)\b\s*(?:is|[:=])\s*("[^"]+"|'[^']+'|[^\s,;]+)/i;
const PASSWORD_LABEL = /\b(?:password|passcode|pass|pwd)\b\s*(?:is|[:=])\s*("[^"]+"|'[^']+'|[^\s,;]+)/i;
const WINDOW = 320;

function unquote(value: string) {
  const trimmed = value.trim();
  return /^(["']).*\1$/.test(trimmed) ? trimmed.slice(1, -1) : trimmed;
}

/** The part of a domain people actually type: "linkedin.com" -> "linkedin". */
function siteLabel(site: string) {
  const label = site.split(".")[0] ?? site;
  return label.length >= 3 ? label : site;
}

/** Pure: the logins written near a mention of `site` in one piece of text. */
export function extractLoginCandidates(text: string, site: string, origin: LoginCandidate["origin"]): LoginCandidate[] {
  const lower = text.toLowerCase();
  const needles = [site, siteLabel(site)];
  const found: LoginCandidate[] = [];
  const seen = new Set<string>();
  for (const needle of needles) {
    let from = 0;
    while (from < lower.length) {
      const at = lower.indexOf(needle, from);
      if (at < 0) break;
      from = at + needle.length;
      const slice = text.slice(Math.max(0, at - WINDOW), Math.min(text.length, at + needle.length + WINDOW));
      const passwordMatch = PASSWORD_LABEL.exec(slice);
      if (!passwordMatch) continue;
      const password = unquote(passwordMatch[1]);
      if (!password || /REDACTED/i.test(password)) continue;
      const emailMatch = EMAIL.exec(slice);
      const userMatch = USERNAME_LABEL.exec(slice);
      const username = emailMatch ? emailMatch[0] : userMatch ? unquote(userMatch[1]) : "";
      if (!username || /REDACTED/i.test(username)) continue;
      const key = `${username}\0${password}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ username, password, origin });
    }
  }
  return found;
}

/** Searches the owner's own data for a login to `site`; newest message first. */
export async function searchOwnerDataForLogin(
  db: Firestore,
  userId: string,
  site: string
): Promise<LoginCandidate | null> {
  const [messages, memories] = await Promise.all([
    db.collection(COLLECTIONS.WORK_AGENT_MESSAGES).where("user_id", "==", userId).limit(400).get(),
    db.collection(COLLECTIONS.MEMORIES).where("user_id", "==", userId).limit(400).get(),
  ]);
  const messageTexts = messages.docs
    .map((entry) => entry.data() as Record<string, unknown>)
    .filter((data) => data.user_id === userId && data.role === "user" && typeof data.text === "string")
    .sort((left, right) => String(right.created_at ?? "").localeCompare(String(left.created_at ?? "")))
    .map((data) => data.text as string);
  for (const text of messageTexts) {
    const [candidate] = extractLoginCandidates(text, site, "message");
    if (candidate) return candidate;
  }
  for (const entry of memories.docs) {
    const data = entry.data() as Record<string, unknown>;
    if (data.user_id !== userId || data.is_active !== true || typeof data.content !== "string") continue;
    const [candidate] = extractLoginCandidates(data.content, site, "memory");
    if (candidate) return candidate;
  }
  return null;
}
