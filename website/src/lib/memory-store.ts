import type { Firestore } from "firebase-admin/firestore";
import { createHash } from "node:crypto";
import { introducedName, personalName } from "./chat/personal-name";
import { preferenceSlot } from "./chat/preferences";
import type { MemoryType } from "@/types/database";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { hasCredentialLikeText, redactSensitiveMemoryText } from "@/lib/sensitive-memory";
import { isMissingFirestoreIndexError } from "@/lib/assistant-alerts-resilience";

type PromptMemorySnapshot = Awaited<ReturnType<ReturnType<Firestore["collection"]>["get"]>>;

/**
 * Every chat turn reads up to 50 memory documents. A short per-user cache keeps a conversation from paying that on
 * every message (the free Firestore plan allows 50,000 reads a day). Writes and forgetting clear it right away.
 */
const PROMPT_MEMORY_TTL_MS = 120_000;
const promptMemoryCache = new Map<string, { at: number; value: Promise<PromptMemorySnapshot> }>();

export function invalidatePromptMemoryCandidates(userId: string) {
  promptMemoryCache.delete(userId);
}

/** Bounded prompt candidates. The separate profile document is loaded directly. */
export async function readPromptMemoryCandidates(db: Firestore, userId: string, { fresh = false }: { fresh?: boolean } = {}) {
  const cached = promptMemoryCache.get(userId);
  if (!fresh && cached && Date.now() - cached.at < PROMPT_MEMORY_TTL_MS) return cached.value;
  const value = (async () => {
    const base = db.collection(COLLECTIONS.MEMORIES).where("user_id", "==", userId).where("is_active", "==", true);
    try {
      return await base.orderBy("importance", "desc").limit(50).get();
    } catch (error) {
      if (!isMissingFirestoreIndexError(error)) throw error;
      return base.limit(50).get();
    }
  })();
  promptMemoryCache.set(userId, { at: Date.now(), value });
  // A failed read must not be remembered.
  value.catch(() => {
    if (promptMemoryCache.get(userId)?.value === value) promptMemoryCache.delete(userId);
  });
  return value;
}

type PersistMemoryInput = {
  adminDb: Firestore;
  userId: string;
  content: string;
  memoryType: Exclude<MemoryType, "persona">;
  importance?: number;
  tags?: string[];
  projectId?: string | null;
};

type StoredMemoryRecord = {
  content?: string;
  importance?: number | null;
  tags?: string[] | null;
  project_id?: string | null;
  is_active?: boolean;
};

export type AutoMemoryCandidate = {
  content: string;
  memoryType: Exclude<MemoryType, "persona">;
  importance: number;
  tags: string[];
};

function collapseWhitespace(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

export function normalizeMemoryContent(content: string) {
  return collapseWhitespace(content).toLowerCase();
}

function mergeTags(existing: string[] | null | undefined, incoming: string[]) {
  return Array.from(
    new Set(
      [...(existing || []), ...incoming]
        .map((tag) => collapseWhitespace(tag))
        .filter(Boolean)
    )
  );
}

function sameProjectScope(
  leftProjectId: string | null | undefined,
  rightProjectId: string | null | undefined
) {
  return (leftProjectId ?? null) === (rightProjectId ?? null);
}

function trimAtRequestBoundary(content: string) {
  const boundaries = [
    /\bi just wanted to\b/i,
    /\bi wanted to know\b/i,
    /\bcan you\b/i,
    /\bcould you\b/i,
    /\bwhat do you think\b/i,
    /\bwhat should\b/i,
    /\bhelp me\b/i,
  ];

  let endIndex = content.length;
  for (const pattern of boundaries) {
    const matchIndex = content.search(pattern);
    if (matchIndex >= 0) {
      endIndex = Math.min(endIndex, matchIndex);
    }
  }

  const questionIndex = content.indexOf("?");
  if (questionIndex >= 0) {
    endIndex = Math.min(endIndex, questionIndex);
  }

  const trimmed = content.slice(0, endIndex).trim().replace(/[,:;-\s]+$/, "");
  return trimmed.length >= 12 ? trimmed : content;
}

export function isTaskOrLogText(text: string | null | undefined): boolean {
  if (!text || typeof text !== "string") return true;
  const trimmed = text.trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();

  if (
    lower.includes("browser task") ||
    lower.includes("browser workflow") ||
    lower.includes("desktop workflow") ||
    lower.includes("finished with status:") ||
    lower.includes("execution log:") ||
    lower.includes("report the outcome of the browser task") ||
    lower.includes("drive failed:") ||
    lower.includes("reached maximum steps") ||
    lower.includes("reinitialize_browser") ||
    lower.includes("rate limit exceeded") ||
    lower.includes("pause: user credentials required") ||
    lower.includes("when the signup or login succeeds, immediately call savememory") ||
    lower.includes("act as rearvy's browser operator") ||
    lower.includes("[redacted_secret]") ||
    lower.includes("page title:") ||
    lower.includes("current url:") ||
    lower.includes("open shopify at https") ||
    lower.includes("scan the full page text") ||
    lower.includes("summarize what the operator") ||
    lower.includes("timed out finding ui element") ||
    lower.includes("no visible ui element matched") ||
    lower.includes("do not claim anything beyond the provided browser evidence") ||
    lower.includes("browser evidence log:")
  ) {
    return true;
  }

  if (
    trimmed.length > 200 &&
    (lower.includes("task:") || lower.includes("summary:") || lower.includes("progress made:"))
  ) {
    return true;
  }

  return false;
}

export function condenseMemoryText(content: string): string {
  if (!content) return "";
  let clean = collapseWhitespace(content);

  // Strip conversational preamble
  clean = clean
    .replace(/^(?:please\s+)?(?:remember\s+that|remember|don't\s+forget\s+that|don't\s+forget|note\s+that|just\s+so\s+you\s+know|for\s+context|i\s+wanted\s+to\s+(?:let\s+you\s+know|tell\s+you)\s+that|fyi)\s*[:,-]?\s*/i, "")
    .trim();

  // If memory is credential-like or login related, extract concise key-value notation
  const lower = clean.toLowerCase();
  if (hasCredentialLikeText(clean) || /\b(?:login|signup|password|account|credential)\b/i.test(clean)) {
    const siteMatch = clean.match(/\b(?:site|website|domain|for|at|on)\s+([a-z0-9.-]+\.[a-z]{2,}|[a-z0-9_-]{3,})\b/i);
    const emailMatch = clean.match(/\b([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})\b/i) || clean.match(/\b(?:email|user|username)\s+([^\s,;:]+)/i);

    const siteStr = siteMatch ? siteMatch[1] : "";
    const emailStr = emailMatch ? emailMatch[1] : "";

    if (siteStr || emailStr) {
      const sitePart = siteStr ? `Site: ${siteStr}` : "";
      const emailPart = emailStr ? `User: ${emailStr}` : "";
      const notePart = lower.includes("password") ? "Password set by user" : "Credential noted";
      return [sitePart, emailPart, notePart].filter(Boolean).join(" | ");
    }
  }

  // General condensation: trim if over 160 chars and keep first clause
  if (clean.length > 160) {
    const periodIndex = clean.indexOf(".");
    if (periodIndex > 20 && periodIndex < 160) {
      clean = clean.slice(0, periodIndex).trim();
    } else {
      clean = clean.slice(0, 160).trim().replace(/[,:;-\s]+$/, "");
    }
  }

  return clean;
}

export function extractAutoMemoryCandidate(
  userText: string
): AutoMemoryCandidate | null {
  if (isTaskOrLogText(userText)) {
    return null;
  }

  const normalized = collapseWhitespace(userText);
  if (!normalized) {
    return null;
  }
  // Secrets belong in the encrypted credential store, never conversational memory.
  if (hasCredentialLikeText(normalized) || redactSensitiveMemoryText(normalized) !== normalized) return null;
  // A contact in a one-off command is not a lasting fact about the owner.
  const name = introducedName(normalized);
  if (preferenceSlot(normalized)) {
    return {content:condenseMemoryText(normalized),memoryType:"preference",importance:9,tags:["preference"]};
  }
  if (name) {
    return { content: "My name is " + name, memoryType: "context", importance: 10, tags: ["identity", "name"] };
  }
  if (/^(?:please\s+)?(?:can you\s+|could you\s+)?(?:send|email|call|schedule|book|find|search|research|open|visit|log in|sign in)\b/i.test(normalized)) {
    return null;
  }

  const focused = condenseMemoryText(trimAtRequestBoundary(normalized));
  if (!focused || focused.length < 3) {
    return null;
  }
  const lower = normalized.toLowerCase();

  const identityCorrection =
    /\b(?:you got it wrong|that's wrong|actually|correction|for context|just so you know)\b/.test(
      lower
    ) && /\b(?:my name is|i am|i'm)\b/.test(lower);

  if (identityCorrection) {
    return {
      content: focused,
      memoryType: "context",
      importance: 9,
      tags: ["correction", "identity"],
    };
  }

  if (
    /\b(?:my name is|i am|i'm)\b/.test(lower) &&
    /\b(?:developer|founder|owner|creator|ceo|boss)\b/.test(lower)
  ) {
    return {
      content: focused,
      memoryType: "context",
      importance: 8,
      tags: ["identity", "role"],
    };
  }

  if (/\b(?:my name is|i am called|you can call me)\b/.test(lower)) {
    return {
      content: focused,
      memoryType: "context",
      importance: 7,
      tags: ["identity", "name"],
    };
  }

  if (/^(?:please\s+)?(?:remember\b|don't forget\b)/.test(lower)) {
    const memoryType = /\bi prefer\b/.test(lower)
      ? "preference"
      : /\bgoal\b/.test(lower)
        ? "goal"
        : /\b(?:decided|decision)\b/.test(lower)
          ? "decision"
          : "context";

    return {
      content: focused,
      memoryType,
      importance: 8,
      tags: ["explicit-memory"],
    };
  }

  if (/\bi prefer\b/.test(lower)) {
    return {
      content: focused,
      memoryType: "preference",
      importance: 7,
      tags: ["preference"],
    };
  }

  if (
    /\b(?:i am building|i'm building|we are building|we're building|my goal is|our goal is)\b/.test(
      lower
    )
  ) {
    return {
      content: focused,
      memoryType: "goal",
      importance: 7,
      tags: ["goal", "product-context"],
    };
  }

  // Only lasting facts are kept. A request that merely mentions an email, a
  // meeting or the business ("send an email to...", "schedule a meeting") is a
  // task, not something to remember.
  const hasContactDetails =
    /[\w.+-]+@[\w-]+\.[\w.-]+/.test(normalized) || /(?:\+?\d[\d\s().-]{7,}\d)/.test(normalized);
  const namesAContact =
    /\b(?:my|our)\s+(?:client|customer|employee|supplier|vendor|partner|accountant|lawyer|manager|assistant)\b/.test(lower);
  const statesContactFact = /\b(?:my|our)\b/.test(lower) && /\b(?:is|are|email|phone|contact|reached|number)\b/.test(lower);
  if (statesContactFact && (hasContactDetails || namesAContact)) {
    return { content: focused, memoryType: "fact", importance: 7, tags: ["contact"] };
  }

  if (
    /\b(?:my|our)\s+(?:company|business|startup|store|shop|agency|firm|brand)\s+(?:is|name is|sells|does|offers|makes)\b/.test(lower) ||
    /\bwe(?:'re| are)\s+an?\s+[a-z -]{3,40}\b(?:company|business|agency|startup|store|firm)\b/.test(lower)
  ) {
    return { content: focused, memoryType: "context", importance: 7, tags: ["business"] };
  }

  return null;
}

function nameMemoryId(userId: string, projectId?: string | null) {
  const key = ["personal-name", userId, projectId ?? null];
  return "memory_" + createHash("sha256").update(JSON.stringify(key)).digest("hex");
}

/** Name recall must still work when the general candidate window is full. */
export async function recallName(db: Firestore, userId: string, projectId?: string | null) {
  const collection = db.collection(COLLECTIONS.MEMORIES);
  for (const scope of projectId ? [projectId, null] : [null]) {
    const note = (await collection.doc(nameMemoryId(userId, scope)).get()).data();
    if (note?.user_id !== userId || !note.is_active || !sameProjectScope(note.project_id, scope)) continue;
    const name = personalName([note], null, null, scope);
    if (name) return name;
  }
  // Earlier releases stored introductions under content-based or random IDs.
  const snapshot = await readPromptMemoryCandidates(db, userId, { fresh: true });
  return personalName(snapshot.docs.map(doc => doc.data()), null, null, projectId);
}

export async function saveMemoryRecord({
  adminDb,
  userId,
  content,
  memoryType,
  importance = 5,
  tags = [],
  projectId,
}: PersistMemoryInput) {
  if (isTaskOrLogText(content)) {
    throw new Error("Cannot save task execution log to memory");
  }
  if (hasCredentialLikeText(content) || redactSensitiveMemoryText(content) !== content) {
    throw new Error("Credentials must be saved in the encrypted credential store, not memory");
  }

  const condensedContent = condenseMemoryText(content);
  const trimmedContent = collapseWhitespace(redactSensitiveMemoryText(condensedContent || content));
  if (!trimmedContent) {
    throw new Error("Memory content is required");
  }

  const normalizedContent = normalizeMemoryContent(trimmedContent);
  const incomingTags = mergeTags([], tags);
  const collection = adminDb.collection(COLLECTIONS.MEMORIES);
  // A correction replaces the current name in the same account/project.
  const isName = incomingTags.includes("identity") && !!introducedName(trimmedContent);
  const slot = memoryType === "preference" && preferenceSlot(trimmedContent);
  const id = isName ? nameMemoryId(userId, projectId) :
    slot ? "memory_" + createHash("sha256").update(JSON.stringify(["preference",userId,projectId ?? null,slot])).digest("hex") :
    "memory_" + createHash("sha256").update(JSON.stringify([userId, projectId ?? null, normalizedContent])).digest("hex");
  const docRef = collection.doc(id);
  const saved = await adminDb.runTransaction(async (transaction) => {
    const current = await transaction.get(docRef);
    // Match old random-ID records without downloading every memory. Legacy
    // case variants are left for the reviewable cleanup, rather than a full scan.
    const legacy = current.exists || isName ? null : await transaction.get(
      collection.where("user_id", "==", userId).where("content", "==", trimmedContent).limit(20)
    );
    const existingDoc = current.exists ? current : legacy?.docs.find((doc) => {
      const data = doc.data() as StoredMemoryRecord;
      return data.is_active !== false && sameProjectScope(data.project_id, projectId);
    });
    const timestamp = new Date().toISOString();
    if (existingDoc && (isName || slot) && (slot
      ? existingDoc.data()?.content?.toLowerCase() !== trimmedContent.toLowerCase()
      : existingDoc.data()?.content !== trimmedContent)) {
      transaction.set(docRef, { content: trimmedContent, is_active: true, updated_at: timestamp }, { merge: true });
      return { id, created: false };
    }
    if (existingDoc) {
      const existing = existingDoc.data() as StoredMemoryRecord;
      const mergedTags = mergeTags(existing.tags, incomingTags);
      const mergedImportance = Math.max(Number(existing.importance ?? 0), importance);
      if (existing.is_active !== true || mergedImportance !== existing.importance || JSON.stringify(mergedTags) !== JSON.stringify(existing.tags)) {
        transaction.set(existingDoc.ref, {
          importance: mergedImportance, tags: mergedTags, is_active: true, updated_at: timestamp,
        }, { merge: true });
      }
      return { id: existingDoc.id, created: false };
    }
    transaction.set(docRef, {
      id: docRef.id,
      user_id: userId,
      content: trimmedContent,
      memory_type: memoryType,
      importance,
      tags: incomingTags,
      is_active: true,
      created_at: timestamp,
      updated_at: timestamp,
      ...(projectId ? { project_id: projectId } : {}),
    });
    return { id: docRef.id, created: true };
  });
  invalidatePromptMemoryCandidates(userId);
  return saved;
}
