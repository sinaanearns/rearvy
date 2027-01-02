import {
  rank,
  type Match,
  type Candidate,
  reference,
  resume,
  freshStart,
  historyQuestion,
  terms,
  excerpt,
  historyPeriod,
} from "./history-language";
export { recallRules } from "./history-language";
import type { Firestore } from "firebase-admin/firestore";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { isTaskOrLogText } from "@/lib/memory-store";
import {
  hasCredentialLikeText,
  redactSensitiveMemoryText,
} from "@/lib/sensitive-memory";
import { historyPages, searchRows } from "./history-index";
import type { TenantContext } from "@/lib/tenancy/context";
import { isLegacySystemChat } from "./system-chats";
import { introducedName, nameQuestion } from "./personal-name";
import { detectSimpleGreetingIntent } from "@/lib/ai/simple-greeting";

type Scope = {
  tenant: TenantContext;
  chatId: string;
  projectId?: string | null;
  query: string;
  firstTurn: boolean;
  replayLimit?: number;
  timeZone?: string;
  authorization?: string | null;
};
type Turn = { role: "user" | "assistant"; text: string };
function clean(value: unknown, limit: number) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    isTaskOrLogText(value) ||
    hasCredentialLikeText(value) ||
    redactSensitiveMemoryText(value) !== value ||
    /https?:\/\/\S*[?#]|data:\w+\/|(?:do not|don['’]t) (?:save|remember)|manpower (?:request|result) #|^\s*(?:hi|hey|hello|thanks?|ok(?:ay)?|yes|no|sure|good (?:morning|evening))[\s!.?]*$/i.test(
      value,
    )
  )
    return "";
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length <= limit) return text;
  const tail = Math.floor(limit * 0.4);
  return text.slice(0, limit - tail - 3) + " … " + text.slice(-tail);
}

function millis(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string") return Date.parse(value);
  if (
    value &&
    typeof value === "object" &&
    "toMillis" in value &&
    typeof value.toMillis === "function"
  )
    return value.toMillis();
  return NaN;
}

export function privateThread(
  chat: Record<string, unknown>,
  tenant: TenantContext,
) {
  const members = chat.participant_ids;
  return (
    chat.user_id === tenant.userId &&
    !chat.is_group &&
    !chat.invite_code &&
    !chat.is_archived &&
    !chat.is_deleted &&
    !chat.deleted_at &&
    !chat.agent_id &&
    !chat.system_chat_type &&
    !isLegacySystemChat(chat) &&
    (members == null ||
      (Array.isArray(members) &&
        members.every((id) => id === tenant.userId))) &&
    (chat.tenant_id ?? chat.business_id ?? tenant.userId) === tenant.tenantId &&
    (chat.tenant_kind ?? (chat.business_id ? "business" : "solo")) ===
      tenant.kind &&
    (tenant.kind === "solo" || chat.tenant_role === tenant.role)
  );
}

function searchableText(row: Record<string, unknown>, userId: string) {
  if (
    row.is_deleted ||
    row.deleted_at ||
    (row.role === "user" && row.sender_id && row.sender_id !== userId)
  )
    return "";
  const content =
    typeof row.content === "string" && row.content.trim()
      ? row.content
      : Array.isArray(row.parts)
        ? row.parts
            .filter((p) => p?.type === "text" && typeof p.text === "string")
            .map((p) => p.text)
            .join(" ")
        : "";
  const text = clean(content, Infinity);
  if (
    row.role === "user" &&
    (nameQuestion(text) ||
      introducedName(text) ||
      detectSimpleGreetingIntent(text))
  )
    return "";
  return text;
}

function eligible(data: Record<string, unknown> | undefined, scope: Scope) {
  return (
    !!data &&
    privateThread(data, scope.tenant) &&
    (data.project_id ?? null) === (scope.projectId ?? null)
  );
}

// Re-authorize every selected source. A cache hit cannot restore a removed
// message, a formerly private thread or text changed since the search.
async function readMatch(
  db: Firestore,
  scope: Scope,
  match: Match,
  keywords: string[],
  budget: number,
) {
  const { chat, rows } = match;
  const selected =
    rows.length <= budget
      ? rows
      : [
          rows[0],
          ...rows
            .slice(1)
            .sort(
              (a, b) =>
                keywords.filter((k) => b.words.has(k)).length -
                keywords.filter((k) => a.words.has(k)).length,
            )
            .slice(0, budget - 1),
        ].sort((a, b) => a.time - b.time);
  const paired = new Map<string, ReturnType<typeof getPair>>();
  function getPair(id: string) {
    return db
      .collection(COLLECTIONS.CHATS)
      .doc(chat.id)
      .collection("text_turns")
      .doc(id)
      .get();
  }
  function readPair(id: string) {
    const pending = paired.get(id) ?? getPair(id);
    paired.set(id, pending);
    return pending;
  }
  const [thread, ...messages] = await Promise.all([
    db.collection(COLLECTIONS.CHATS).doc(chat.id).get(),
    ...selected.map((row) =>
      row.paired
        ? readPair(row.id)
        : db.collection(COLLECTIONS.MESSAGES).doc(row.id).get(),
    ),
  ]);
  const data = thread.data();
  if (!eligible(data, scope)) return;
  const turns: Turn[] = [];
  for (const [i, doc] of messages.entries()) {
    const raw = doc.data();
    const message =
      raw && selected[i].paired
        ? {
            ...raw,
            chat_id: chat.id,
            role: selected[i].role,
            content: selected[i].role === "user" ? raw.question : raw.answer,
          }
        : raw;
    if (
      !message ||
      message.chat_id !== chat.id ||
      message.role !== selected[i].role
    )
      return;
    const text = searchableText(message, scope.tenant.userId);
    if (!text) return;
    const words = terms(text);
    if (keywords.some((k) => selected[i].words.has(k) && !words.has(k))) return;
    turns.push({
      role: selected[i].role,
      text: excerpt(text, keywords, message.role === "user" ? 360 : 540),
    });
  }
  return {
    title: clean(data?.title, 100),
    date: new Date(match.time || chat.updated).toISOString(),
    turns,
  };
}

export async function previousWork(db: Firestore, scope: Scope) {
  const { tenant, chatId, query, firstTurn } = scope;
  const period = historyPeriod(query, scope.timeZone);
  const explicit =
    reference.test(query) ||
    historyQuestion.test(query) ||
    (!!period && /\b(?:we|our|my|chat|chats|history|remember)\b/i.test(query));
  const continuing = explicit || (firstTurn && resume.test(query));
  if (
    !query.trim() ||
    freshStart.test(query) ||
    (!firstTurn && !explicit) ||
    tenant.role === "public" ||
    nameQuestion(query) ||
    detectSimpleGreetingIntent(query) ||
    hasCredentialLikeText(query)
  )
    return "";
  const keywords = Array.from(
    terms(period ? query.replace(period.phrase, "") : query),
  ).slice(0, 24);
  if (!continuing && !keywords.length) return "";
  // The hosted service checks the same Firebase session against Firestore
  // and derives project scope from the current chat. Business workspaces
  // and local-only Firebase projects stay on the tenant-aware local path.
  if (
    tenant.kind === "solo" &&
    !scope.replayLimit &&
    keywords.length &&
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === "demo-rearvy-dev" &&
    /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(scope.authorization ?? "")
  ) {
    try {
      const response = await fetch(
        "https://rearvy-chat.sinaan030.workers.dev/api/chat/recall",
        {
          method: "POST",
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(45000),
          headers: {
            "Content-Type": "application/json",
            Authorization: scope.authorization!,
          },
          body: JSON.stringify({
            query,
            chatId,
            firstTurn,
            timeZone: scope.timeZone,
          }),
        },
      );
      if (response.ok) {
        const result = await response.json();
        if (
          typeof result.context === "string" &&
          result.context &&
          result.context.length < 24000
        )
          return result.context;
      }
    } catch {
      // Preserve local search on a timeout, offline development or a cold index failure.
    }
  }
  const oldest = /\b(?:first|oldest|earliest|original)\b/i.test(query);
  const direction = oldest ? 1 : -1;
  const owned = db
    .collection(COLLECTIONS.CHATS)
    .where("user_id", "==", tenant.userId);
  const candidates: Candidate[] = [];
  for await (const page of historyPages(owned)) {
    for (const doc of page) {
      const data = doc.data();
      if (
        (doc.id === chatId && !(explicit && scope.replayLimit)) ||
        !eligible(data, scope)
      )
        continue;
      const created = millis(data.created_at);
      if (period && created && period.afterEnd(created)) continue;
      const updated = millis(data.updated_at ?? data.created_at) || 0;
      const title = clean(data.title, 100);
      const titleWords = terms(title);
      candidates.push({
        id: doc.id,
        title,
        updated,
        version: doc.updateTime?.toDate().toISOString() ?? String(updated),
        score: keywords.filter((k) => titleWords.has(k)).length,
      });
    }
  }
  candidates.sort(
    (a, b) => b.score - a.score || direction * (a.updated - b.updated),
  );
  const namespace = JSON.stringify([
    tenant.userId,
    tenant.tenantId,
    tenant.kind,
    tenant.role,
    scope.projectId ?? null,
  ]);
  const matches: Match[] = [];
  for (let start = 0; start < candidates.length; start += 20) {
    const batch = candidates.slice(start, start + 20);
    const index = await searchRows(db, namespace, batch, (id, data) => {
      if (data.role !== "user" && data.role !== "assistant") return;
      const text = searchableText(data, tenant.userId);
      const words = terms(text);
      // Keep empty user boundaries so a redacted request's reply cannot
      // accidentally become part of the preceding exchange.
      if (text && !words.size) words.add("");
      return {
        id,
        role: data.role,
        time: millis(data.created_at) || 0,
        words,
      };
    });
    for (const chat of batch) {
      const rows = index.get(chat.id)!;
      const available =
        chat.id === chatId ? rows.slice(0, -scope.replayLimit!) : rows;
      const hit = rank(
        available,
        chat,
        keywords,
        oldest,
        continuing && !keywords.length,
        period,
      );
      if (hit) matches.push(hit);
    }
    if (!keywords.length && !oldest && matches.length) break;
  }
  matches.sort(
    (a, b) =>
      b.score - a.score ||
      direction * (a.time - b.time || a.chat.updated - b.chat.updated),
  );
  const picks = [];
  let remaining = 5;
  for (const match of matches) {
    if (remaining < 1 || (picks.length && !match.score && !period)) break;
    const source = await readMatch(db, scope, match, keywords, remaining);
    if (!source) continue;
    if (period) source.date = period.date(match.time);
    picks.push(source);
    remaining -= source.turns.length;
  }
  if (!picks.length)
    return period && explicit
      ? JSON.stringify({ period: period.prefix, matches: [] })
      : "";
  return JSON.stringify(
    picks.length === 1 ? picks[0] : { ...picks[0], related: picks.slice(1) },
  );
}
