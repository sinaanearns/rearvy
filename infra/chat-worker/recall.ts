import {
  encode,
  passages,
  embedRows,
  scoreRow,
  embeddingModel,
  type Encoder,
  type StoredRow,
} from "./vectors.ts";
import { History, validId } from "./history.ts";
import {
  remember,
  type Index,
} from "../../website/src/lib/chat/history-cache.ts";
import {
  rank,
  terms,
  historyPeriod,
  historyQuestion,
  reference,
  resume,
  freshStart,
  excerpt,
  type SearchRow,
  type Match,
} from "../../website/src/lib/chat/history-language.ts";
import { preferenceSlot } from "../../website/src/lib/chat/preferences.ts";
import {
  nameQuestion,
  introducedName,
  displayName,
} from "../../website/src/lib/chat/personal-name.ts";
import { detectSimpleGreetingIntent } from "../../website/src/lib/ai/simple-greeting.ts";
import {
  hasCredentialLikeText,
  redactSensitiveMemoryText,
} from "../../website/src/lib/sensitive-memory.ts";

// Generic memory-question phrasing otherwise brings other recap requests
// closer to the query than the work the user actually wants to resume.
export function semanticQuery(query: string) {
  const topic = query
    .replace(
      /^(?:please\s+)?(?:what (?:did we|have we|were we) (?:discuss(?:ed)?|say|talk(?:ed)?|decide|working on)|do you remember|can you recall|look (?:up|through) (?:my|our) (?:old |previous )?chats?)\s*(?:about\s+)?/i,
      "",
    )
    .trim();
  const subject = topic.length >= 6 ? topic : query;
  // Give short, abstract queries the same concrete vocabulary as job
  // descriptions and handoff requests in the underlying conversations.
  const concepts = terms(subject);
  const hints = [];
  if (concepts.has("occupation"))
    hints.push("jobs, job titles and employee roles");
  if (concepts.has("delegation"))
    hints.push("who can take over the work and tasks");
  return [subject, ...hints].join(" ").slice(0, 800);
}
type Field = {
  stringValue?: string;
  timestampValue?: string;
  booleanValue?: boolean;
  arrayValue?: { values?: Field[] };
  nullValue?: null;
};
type Doc = { name: string; fields: Record<string, Field>; updateTime: string };
type Row = SearchRow & { slot?: string; sourceVersion?: string };
const index: Index = { size: 0, entries: new Map() };
const idOf = (doc: Doc) => doc.name.split("/").pop()!;
function safe(text = "") {
  return !text ||
    hasCredentialLikeText(text) ||
    redactSensitiveMemoryText(text) !== text ||
    /https?:\/\/\S*[?#]|data:\w+\/|(?:do not|don['’]t) (?:save|remember)|manpower (?:request|result) #/i.test(
      text,
    )
    ? ""
    : text.replace(/\s+/g, " ").trim();
}
function privateChat(doc: Doc, uid: string, project?: string) {
  const f = doc.fields;
  const present = (key: string) =>
    f[key] &&
    !("nullValue" in f[key]) &&
    f[key].booleanValue !== false &&
    f[key].stringValue !== "";
  return (
    validId(idOf(doc)) &&
    f.user_id?.stringValue === uid &&
    f.project_id?.stringValue === project &&
    (!present("participant_ids") ||
      (!!f.participant_ids.arrayValue &&
        (f.participant_ids.arrayValue.values ?? []).every(
          (v) => v.stringValue === uid,
        ))) &&
    ![
      "is_group",
      "is_archived",
      "is_deleted",
      "deleted_at",
      "invite_code",
      "agent_id",
      "system_chat_type",
      "business_id",
    ].some(present) &&
    (!present("tenant_id") || f.tenant_id.stringValue === uid) &&
    (!present("tenant_kind") || f.tenant_kind.stringValue === "solo") &&
    !["Rearvy Chat", "Rearvy Important"].includes(
      f.title?.stringValue?.trim() ?? "",
    )
  );
}
function content(
  doc: Doc,
  uid: string,
  chat: string,
  role: Row["role"],
  paired: boolean,
) {
  const f = doc.fields;
  if (
    f.is_deleted?.booleanValue ||
    (f.deleted_at && !("nullValue" in f.deleted_at)) ||
    (f.sender_id?.stringValue &&
      role === "user" &&
      f.sender_id.stringValue !== uid)
  )
    return "";
  if (
    !paired &&
    (f.chat_id?.stringValue !== chat || f.role?.stringValue !== role)
  )
    return "";
  return safe(
    f[paired ? (role === "user" ? "question" : "answer") : "content"]
      ?.stringValue,
  );
}

// All requests use the caller's verified Firebase session and Firestore rules.
export class RecallHistory extends History {
  private async *pages(
    collectionId: string,
    path = "",
    filter?: [string, string],
  ) {
    let cursor: string | undefined;
    for (;;) {
      const page: { document?: Doc }[] = await this.request(
        path + ":runQuery",
        {
          structuredQuery: {
            from: [{ collectionId }],
            limit: 100,
            orderBy: [
              { field: { fieldPath: "__name__" }, direction: "ASCENDING" },
            ],
            ...(filter && {
              where: {
                fieldFilter: {
                  field: { fieldPath: filter[0] },
                  op: "EQUAL",
                  value: { stringValue: filter[1] },
                },
              },
            }),
            ...(cursor && {
              startAt: { values: [{ referenceValue: cursor }], before: false },
            }),
          },
        },
      );
      const docs = page.flatMap((r) => (r.document ? [r.document] : []));
      yield* docs;
      if (docs.length < 100) return;
      const next = docs.at(-1)!.name;
      if (next === cursor) throw new Error("History cursor stalled");
      cursor = next;
    }
  }
  private async indexed(doc: Doc, collect?: Map<Row, string>) {
    const chat = idOf(doc);
    const key = JSON.stringify([this.uid, doc.name]);
    const hit = index.entries.get(key);
    if (
      !collect &&
      doc.updateTime &&
      hit?.version === doc.updateTime &&
      hit.expires > Date.now()
    )
      return hit.rows as Row[];
    const rows: Row[] = [];
    const add = (d: Doc, role: Row["role"], paired: boolean) => {
      if (!validId(idOf(d))) return;
      const text = content(d, this.uid, chat, role, paired);
      const slot =
        role === "user"
          ? introducedName(text)
            ? "name"
            : preferenceSlot(text)
          : undefined;
      const skip =
        !text ||
        (role === "user" &&
          (slot || nameQuestion(text) || detectSimpleGreetingIntent(text)));
      const words = skip ? new Set<string>() : terms(text);
      if (!skip && !words.size) words.add("");
      const row: Row = {
        id: idOf(d),
        role,
        paired,
        words,
        ...(slot ? { slot } : {}),
        sourceVersion: d.updateTime,
        time:
          Date.parse(
            d.fields.created_at?.timestampValue ??
              d.fields.created_at?.stringValue ??
              d.updateTime,
          ) || 0,
      };
      rows.push(row);
      if (!skip) collect?.set(row, text);
    };
    if (!chat.startsWith("edge_")) {
      for await (const d of this.pages("messages", "", ["chat_id", chat])) {
        const role = d.fields.role?.stringValue;
        if (role === "user" || role === "assistant") add(d, role, false);
      }
    }
    for await (const d of this.pages("text_turns", "/chats/" + chat)) {
      add(d, "user", true);
      add(d, "assistant", true);
    }
    rows.sort(
      (a, b) =>
        a.time - b.time ||
        Number(a.paired) - Number(b.paired) ||
        (a.paired ? a.id.localeCompare(b.id) : 0) ||
        Number(a.role === "assistant") - Number(b.role === "assistant"),
    );
    if (doc.updateTime) remember(index, key, doc.updateTime, rows);
    return rows;
  }
  // Only called over an internal account Durable Object binding. The public
  // request cannot specify documents, versions, stored data or similarity.
  async scoreBatch(
    docs: Doc[],
    keys: string[],
    vector: Float32Array | undefined,
    ai: Encoder,
    store: VectorStorage,
    project?: string,
  ) {
    const sql = store.sql;
    sql.exec(
      "CREATE TABLE IF NOT EXISTS recall_index (chat TEXT, part INTEGER, version TEXT, expires INTEGER, value TEXT, PRIMARY KEY(chat,part))",
    );
    sql.exec("DELETE FROM recall_index WHERE expires < ?", String(Date.now()));
    const queue: Parameters<typeof embedRows>[1] = [];
    const changed = new Set<string>();
    const indexed = await Promise.all(
      docs.map(async (doc) => {
        if (!privateChat(doc, this.uid, project))
          throw new Error("Invalid scope");
        const chat = idOf(doc);
        const version = JSON.stringify([
          embeddingModel,
          2,
          this.uid,
          project,
          doc.updateTime,
        ]);
        const saved = [
          ...sql.exec(
            "SELECT value FROM recall_index WHERE chat=? AND version=? ORDER BY part",
            chat,
            version,
          ),
        ];
        if (saved.length && doc.updateTime) {
          return {
            chat,
            version,
            rows: saved.flatMap((r) => JSON.parse(r.value) as StoredRow[]),
          };
        }
        const collect = new Map<Row, string>();
        const raw = await this.indexed(doc, collect);
        const rows = raw.map((item) => {
          const row: StoredRow = { ...item, words: [...item.words] };
          const text = collect.get(item);
          if (text && vector)
            for (const part of passages(text)) queue.push({ ...part, row });
          return row;
        });
        if (doc.updateTime && vector) changed.add(chat);
        return { chat, version, rows };
      }),
    );
    let complete = true;
    try {
      await embedRows(ai, queue);
    } catch {
      complete = false;
      console.warn("Passage encoding unavailable");
    }
    if (complete)
      store.transactionSync(() => {
        for (const { chat, version, rows } of indexed) {
          if (!changed.has(chat)) continue;
          // SQLite rows have a size limit. Chunk the index and replace all
          // parts atomically so a partial reindex is never served.
          const parts: string[] = [];
          let group: StoredRow[] = [],
            size = 0;
          for (const row of rows) {
            const length = JSON.stringify(row).length;
            if (size + length > 400000 && group.length) {
              parts.push(JSON.stringify(group));
              group = [];
              size = 0;
            }
            group.push(row);
            size += length;
          }
          parts.push(JSON.stringify(group));
          if (parts.some((part) => part.length > 480000)) continue;
          sql.exec("DELETE FROM recall_index WHERE chat=?", chat);
          for (const [n, part] of parts.entries())
            sql.exec(
              "INSERT INTO recall_index VALUES (?,?,?,?,?)",
              chat,
              String(n),
              version,
              String(Date.now() + 86400000),
              part,
            );
        }
      });
    return {
      complete,
      groups: indexed.map(({ rows }) =>
        rows.map((row) => scoreRow(row, vector, keys)),
      ),
    };
  }
  async recall(
    query: string,
    current: Doc | null,
    project?: string,
    zone?: string,
    account?: unknown,
    search?: SearchBinding,
    firstTurn = false,
  ) {
    if (current) project = current.fields.project_id?.stringValue;
    if (
      (current && !privateChat(current, this.uid, project)) ||
      freshStart.test(query) ||
      hasCredentialLikeText(query) ||
      detectSimpleGreetingIntent(query)
    )
      return;
    const identity = nameQuestion(query);
    const period = historyPeriod(query, zone);
    const explicit =
      reference.test(query) ||
      historyQuestion.test(query) ||
      (!!period && /\b(we|our|my|chat|chats|remember)\b/i.test(query));
    if (current && !identity && !explicit && !firstTurn) return;
    const keys = [
      ...terms(period ? query.replace(period.phrase, "") : query),
    ].slice(0, 24);
    const oldest = /\b(first|oldest|earliest|original)\b/i.test(query);
    const matches: Match[] = [];
    const facts = new Map<string, { doc: Doc; row: Row }>();
    const docs: Doc[] = [];
    for await (const doc of this.pages("chats", "", ["user_id", this.uid])) {
      const created = Date.parse(
        doc.fields.created_at?.timestampValue ??
          doc.fields.created_at?.stringValue ??
          "",
      );
      if (period && created && period.afterEnd(created)) continue;
      if (privateChat(doc, this.uid, project)) docs.push(doc);
    }
    const vector =
      search && !identity && keys.length && safe(query)
        ? await encode(search.ai, [semanticQuery(query)])
            .then((v) => v[0])
            .catch(() => undefined)
        : undefined;
    let vectorComplete = !!vector;
    const batchSize = search ? 8 : 4;
    for (let i = 0; i < docs.length; i += batchSize) {
      const batch = docs.slice(i, i + batchSize);
      let groups: Row[][];
      if (search) {
        const response = await search.target.fetch(
          new Request("https://internal/internal/recall-batch", {
            method: "POST",
            headers: { Authorization: search.authorization },
            body: JSON.stringify({
              uid: this.uid,
              project,
              docs: batch,
              keys,
              vector: vector && Array.from(vector),
            }),
          }),
        );
        if (!response.ok) throw new Error("Private index unavailable");
        const result = (await response.json()) as {
          complete: boolean;
          groups: ReturnType<typeof scoreRow>[][];
        };
        if (!result.complete) vectorComplete = false;
        groups = result.groups.map((group) =>
          group.map((row) => ({ ...row, words: new Set(row.words) })),
        );
      } else groups = await Promise.all(batch.map((doc) => this.indexed(doc)));
      batch.forEach((doc, j) => {
        const rows = groups[j];
        for (const row of rows) {
          if (row.slot && row.time > (facts.get(row.slot)?.row.time ?? -1))
            facts.set(row.slot, { doc, row });
        }
        if (identity || doc.name === current?.name) return;
        const title = safe(doc.fields.title?.stringValue).slice(0, 100);
        const words = terms(title);
        const hit = rank(
          rows,
          {
            id: idOf(doc),
            title,
            version: doc.updateTime,
            updated: Date.parse(doc.updateTime),
            score: keys.filter((k) => words.has(k)).length,
          },
          keys,
          oldest,
          !keys.length && (explicit || resume.test(query)),
          period,
          explicit,
        );
        if (hit) {
          // Recaps can still be found, but prefer primary sources over
          // later attempts to recall them, especially unsuccessful ones.
          if (
            keys.length &&
            (reference.test(title) || historyQuestion.test(title))
          )
            hit.score *= 0.12;
          matches.push(hit);
        }
      });
    }
    // Recheck access and record versions even on warm cache hits.
    const read = async (chat: string, version: string, rows: Row[]) => {
      const owner = await this.owned(chat);
      if (
        !privateChat(owner, this.uid, project) ||
        owner.updateTime !== version
      )
        return [];
      const sources = new Map<string, Doc>();
      const turns = [];
      for (const row of rows) {
        const path = row.paired
          ? "/chats/" + chat + "/text_turns/" + row.id
          : "/messages/" + row.id;
        const doc = sources.get(path) ?? (await this.request<Doc>(path));
        sources.set(path, doc);
        const text = content(doc, this.uid, chat, row.role, !!row.paired);
        if (
          !text ||
          (row.sourceVersion && row.sourceVersion !== doc.updateTime) ||
          doc.name !== owner.name.split("/chats/")[0] + path ||
          keys.some((k) => row.words.has(k) && !terms(text).has(k))
        )
          return [];
        turns.push({
          role: row.role,
          text: excerpt(
            (row.similarity ?? 0) >= (explicit ? 0.54 : 0.64) &&
              text.length > 800
              ? text.slice(row.offset ?? 0, (row.offset ?? 0) + 800)
              : text,
            keys,
            800,
          ),
        });
      }
      return turns;
    };
    if (identity) {
      const fact = facts.get("name");
      const name =
        (fact &&
          introducedName(
            (await read(idOf(fact.doc), fact.doc.updateTime, [fact.row]))[0]
              ?.text ?? "",
          )) ??
        displayName(account);
      return name ? { reply: "Your name is " + name + "." } : undefined;
    }
    matches.sort(
      (a, b) => b.score - a.score || (oldest ? 1 : -1) * (a.time - b.time),
    );
    const picks = [];
    let semanticOnly = false;
    let budget = 5;
    for (const m of matches) {
      if (!budget || (picks.length && !m.score && !period)) break;
      if (
        keys.length &&
        picks.length &&
        (reference.test(m.chat.title) || historyQuestion.test(m.chat.title))
      )
        continue;
      const turns = await read(
        m.chat.id,
        m.chat.version,
        m.rows.slice(0, budget),
      );
      if (!turns.length) continue;
      if (
        keys.length &&
        turns.some(
          (t) =>
            t.role === "assistant" &&
            /no matching conversation|could(?: not|n.t) find (?:any |a )?(?:matching |previous )?conversation/i.test(
              t.text,
            ),
        )
      )
        continue;
      if (
        m.chat.score === 0 &&
        m.score > 0 &&
        !m.rows.some((r) => keys.some((k) => r.words.has(k)))
      )
        semanticOnly = true;
      picks.push({
        title: m.chat.title,
        date: period ? period.date(m.time) : new Date(m.time).toISOString(),
        turns,
      });
      budget -= turns.length;
    }
    const preferences = [];
    for (const [slot, { doc, row }] of facts) {
      if (!budget || period) break;
      if (slot === "name" || slot === preferenceSlot(query)) continue;
      const text = (await read(idOf(doc), doc.updateTime, [row]))[0]?.text;
      if (text && preferenceSlot(text) === slot) {
        preferences.push(text);
        budget--;
      }
    }
    if (picks.length || preferences.length || explicit)
      return {
        mode: vectorComplete
          ? semanticOnly
            ? "vector-semantic"
            : "vector"
          : "keyword",
        context: JSON.stringify({
          period: period?.prefix,
          matches: picks.map(({ turns, ...source }) => ({
            ...source,
            userRequest: turns[0].text,
            assistantReplies: turns.slice(1).map((turn) => turn.text),
          })),
          preferences,
        }),
      };
  }
}

export type VectorStorage = {
  sql: {
    exec(query: string, ...params: string[]): Iterable<{ value: string }>;
  };
  transactionSync<T>(fn: () => T): T;
};
export type SearchBinding = {
  target: { fetch(request: Request): Promise<Response> };
  ai: Encoder;
  authorization: string;
};
export async function recallBatch(
  req: Request,
  ai: Encoder,
  store: VectorStorage,
) {
  const { uid, docs, keys, project, vector } = (await req.json()) as {
    uid: string;
    docs: Doc[];
    keys: string[];
    project?: string;
    vector?: number[];
  };
  const history = new RecallHistory(uid, req.headers.get("authorization")!);
  return Response.json(
    await history.scoreBatch(
      docs,
      keys,
      vector && Float32Array.from(vector),
      ai,
      store,
      project,
    ),
  );
}
