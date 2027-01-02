import type { Firestore, Query, DocumentData } from "firebase-admin/firestore";
import { COLLECTIONS } from "@/lib/firebase/schema";

// A page size limits a single read, never the number of searchable records.
// Firestore's implicit document-ID order includes old records lacking dates
// and gives a stable cursor even when many messages have the same timestamp.
export async function* historyPages(query: Query) {
  const size = 100;
  let page = query.limit(size);
  while (true) {
    const { docs } = await page.get();
    yield docs;
    if (docs.length < size) break;
    page = query.startAfter(docs[docs.length - 1]).limit(size);
  }
}

export type HistorySource = { id: string; version: string };
import type { SearchRow } from "./history-language";
import { remember, type Index } from "./history-cache";
const indexes = new WeakMap<Firestore, Index>();
export async function searchRows(
  db: Firestore,
  namespace: string,
  sources: HistorySource[],
  parse: (id: string, data: DocumentData) => SearchRow | undefined,
) {
  let index = indexes.get(db);
  if (!index) {
    index = { size: 0, entries: new Map() };
    indexes.set(db, index);
  }
  const result = new Map<string, SearchRow[]>();
  const missing: HistorySource[] = [];
  const key = (id: string) => JSON.stringify([namespace, id]);
  for (const source of sources) {
    const entry = index.entries.get(key(source.id));
    if (
      entry &&
      entry.expires > Date.now() &&
      entry.version === source.version
    ) {
      result.set(source.id, entry.rows);
    } else {
      result.set(source.id, []);
      missing.push(source);
    }
  }
  if (missing.length) {
    const ids = missing.map((s) => s.id);
    const base = db
      .collection(COLLECTIONS.MESSAGES)
      .where("chat_id", "in", ids);
    const query =
      base.select?.(
        "chat_id",
        "role",
        "sender_id",
        "content",
        "created_at",
        "parts",
        "deleted_at",
        "is_deleted",
      ) ?? base;
    for await (const docs of historyPages(query)) {
      for (const doc of docs) {
        const id = doc.data().chat_id;
        if (!ids.includes(id)) continue;
        const row = parse(doc.id, doc.data());
        if (row) result.get(id)!.push(row);
      }
    }
    for (let i = 0; i < missing.length; i += 5) {
      await Promise.all(
        missing.slice(i, i + 5).map(async (source) => {
          const rows = result.get(source.id)!;
          // Hosted turns store the question and answer together. Older Next
          // chats may also have received replies through the hosted client.
          const ref = db.collection(COLLECTIONS.CHATS).doc(source.id);
          const turns = ref.collection?.("text_turns");
          if (turns)
            for await (const docs of historyPages(turns)) {
              for (const doc of docs) {
                const data = doc.data();
                for (const role of ["user", "assistant"] as const) {
                  const row = parse(doc.id, {
                    ...data,
                    role,
                    content: role === "user" ? data.question : data.answer,
                  });
                  if (row) rows.push({ ...row, paired: true });
                }
              }
            }
          rows.sort(
            (a, b) =>
              a.time - b.time ||
              Number(!!a.paired) - Number(!!b.paired) ||
              (a.paired && b.paired ? a.id.localeCompare(b.id) : 0) ||
              Number(a.role === "assistant") - Number(b.role === "assistant") ||
              a.id.localeCompare(b.id),
          );
          remember(index, key(source.id), source.version, rows);
        }),
      );
    }
  }
  return result;
}
