import { randomUUID } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { getPath } from "./nodes/helpers";
import { byteLength, packJson, unpackJson } from "./json";
import { FLOW_LIMITS } from "./limits";
import { nowIso, shortHash } from "./store";
import { FlowError } from "./types";
import type { TableFilter, TableGateway, TableRow } from "./services-types";

/**
 * Rearvy's built-in data tables. Keyed rows live at a deterministic document id,
 * so "upsert by email" is a single read and write with no scanning.
 */

const TABLE_NAME = /^[a-z][a-z0-9_]{0,39}$/;

function metaId(userId: string, table: string) {
  return `${userId}__${table}`;
}

function assertTable(table: string) {
  if (!TABLE_NAME.test(table)) throw new FlowError("validation", `'${table.slice(0, 40)}' is not a valid table name.`);
}

type Raw = Record<string, unknown>;

function rowFromDoc(id: string, data: Raw): TableRow {
  return {
    id,
    key: typeof data.key === "string" ? data.key : null,
    data: unpackJson<Record<string, unknown>>(data.data_json, {}),
    createdAt: String(data.created_at ?? ""),
    updatedAt: String(data.updated_at ?? ""),
  };
}

function matches(row: TableRow, filter: TableFilter): boolean {
  return Object.entries(filter).every(([field, expected]) => {
    const actual = getPath(row.data, field);
    return JSON.stringify(actual ?? null) === JSON.stringify(expected ?? null);
  });
}

export function createTableStore(db: Firestore, userId: string): TableGateway {
  const metas = db.collection(COLLECTIONS.FLOW_TABLES);
  const rows = db.collection(COLLECTIONS.FLOW_TABLE_ROWS);

  async function loadRows(table: string): Promise<TableRow[]> {
    const snapshot = await rows.where("user_id", "==", userId).where("table", "==", table).limit(FLOW_LIMITS.maxRowsPerTable).get();
    return snapshot.docs.map((doc: { id: string; data: () => Raw }) => rowFromDoc(doc.id, doc.data()));
  }

  async function writeRow(
    table: string,
    key: string | null,
    data: Record<string, unknown>,
    mode: "insert" | "upsert"
  ): Promise<{ row: TableRow; created: boolean }> {
    assertTable(table);
    const json = packJson(data, FLOW_LIMITS.maxRowBytes, "A table row");
    const id = key ? shortHash(userId, table, "k", key) : shortHash(userId, table, "r", randomUUID());
    const rowRef = rows.doc(id);
    const metaRef = metas.doc(metaId(userId, table));
    return db.runTransaction(async (transaction) => {
      const [rowSnap, metaSnap] = await Promise.all([transaction.get(rowRef), transaction.get(metaRef)]);
      const meta = metaSnap.data();
      const count = typeof meta?.row_count === "number" ? meta.row_count : 0;
      const now = nowIso();
      if (rowSnap.exists) {
        if (mode === "insert") throw new FlowError("storage", `A row with key '${key}' already exists in '${table}'. Use upsert to update it.`);
        const current = rowFromDoc(rowRef.id, rowSnap.data() as Raw);
        const merged = { ...current.data, ...data };
        const mergedJson = packJson(merged, FLOW_LIMITS.maxRowBytes, "A table row");
        transaction.set(rowRef, { ...(rowSnap.data() as Raw), data_json: mergedJson, updated_at: now });
        return { row: { ...current, data: merged, updatedAt: now }, created: false };
      }
      if (count >= FLOW_LIMITS.maxRowsPerTable) {
        throw new FlowError("limit", `Table '${table}' already has ${FLOW_LIMITS.maxRowsPerTable} rows, which is the limit.`);
      }
      if (!metaSnap.exists) {
        const tables = await metas.where("user_id", "==", userId).limit(FLOW_LIMITS.maxTablesPerUser + 1).get();
        if (tables.docs.length >= FLOW_LIMITS.maxTablesPerUser) {
          throw new FlowError("limit", `You can have at most ${FLOW_LIMITS.maxTablesPerUser} tables.`);
        }
      }
      transaction.set(rowRef, { user_id: userId, table, key, data_json: json, created_at: now, updated_at: now });
      transaction.set(metaRef, { user_id: userId, name: table, row_count: count + 1, created_at: String(meta?.created_at ?? now), updated_at: now });
      return { row: { id, key, data, createdAt: now, updatedAt: now }, created: true };
    });
  }

  async function adjustCount(table: string, delta: number) {
    if (delta === 0) return;
    const metaRef = metas.doc(metaId(userId, table));
    await db.runTransaction(async (transaction) => {
      const snap = await transaction.get(metaRef);
      const data = snap.data();
      if (!snap.exists || !data) return;
      transaction.set(metaRef, { ...data, row_count: Math.max(0, (typeof data.row_count === "number" ? data.row_count : 0) + delta), updated_at: nowIso() });
    });
  }

  return {
    async list() {
      const snapshot = await metas.where("user_id", "==", userId).limit(100).get();
      return snapshot.docs
        .map((doc: { data: () => Raw }) => ({ name: String(doc.data().name), rows: Number(doc.data().row_count ?? 0) }))
        .sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name));
    },

    async insert(table, data, options) {
      return (await writeRow(table, options?.key ?? null, data, "insert")).row;
    },

    async upsert(table, key, data) {
      return writeRow(table, key, data, "upsert");
    },

    async get(table, key) {
      assertTable(table);
      const snapshot = await rows.doc(shortHash(userId, table, "k", key)).get();
      const data = snapshot.data();
      return snapshot.exists && data && data.user_id === userId ? rowFromDoc(snapshot.id, data) : null;
    },

    async find(table, filter, options) {
      assertTable(table);
      let found = (await loadRows(table)).filter((row) => matches(row, filter));
      const sortBy = options?.sortBy;
      if (sortBy) {
        const read = (row: TableRow) => (sortBy === "_createdAt" ? row.createdAt : sortBy === "_updatedAt" ? row.updatedAt : getPath(row.data, sortBy));
        found = found.sort((a, b) => String(read(a) ?? "").localeCompare(String(read(b) ?? ""), undefined, { numeric: true }));
        if (options?.order === "desc") found.reverse();
      } else {
        found = found.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      }
      return found.slice(0, Math.min(options?.limit ?? 100, 1000));
    },

    async update(table, filter, patch, options) {
      assertTable(table);
      const targets = (await loadRows(table)).filter((row) => matches(row, filter)).slice(0, options?.limit ?? 100);
      const now = nowIso();
      for (const row of targets) {
        const merged = { ...row.data, ...patch };
        await rows.doc(row.id).set({ user_id: userId, table, key: row.key, data_json: packJson(merged, FLOW_LIMITS.maxRowBytes, "A table row"), created_at: row.createdAt, updated_at: now });
      }
      return targets.length;
    },

    async remove(table, filter, options) {
      assertTable(table);
      const targets = (await loadRows(table)).filter((row) => matches(row, filter)).slice(0, options?.limit ?? 100);
      for (const row of targets) await rows.doc(row.id).delete();
      await adjustCount(table, -targets.length);
      return targets.length;
    },

    async count(table, filter) {
      assertTable(table);
      return Object.keys(filter).length === 0
        ? Number((await metas.doc(metaId(userId, table)).get()).data()?.row_count ?? 0)
        : (await loadRows(table)).filter((row) => matches(row, filter)).length;
    },
  };
}

export { byteLength };
