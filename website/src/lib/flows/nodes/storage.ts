import { isPlainObject } from "../json";
import type { NodeContext, NodeTypeDef } from "../node-types";
import { p } from "../params";
import { FlowError, type FlowItem, type FlowRisk } from "../types";
import type { TableRow } from "../services-types";
import { asRecord, cloneJson, derive, simulatedEffect } from "./helpers";

const TABLE_NAME = /^[a-z][a-z0-9_]{0,39}$/;
const WRITES = new Set(["insert", "upsert", "update", "delete"]);

export function rowToItemJson(row: TableRow): Record<string, unknown> {
  return { ...row.data, _rowId: row.id, _key: row.key, _createdAt: row.createdAt, _updatedAt: row.updatedAt };
}

export const tableNode: NodeTypeDef = {
  type: "storage.table",
  label: "Data table",
  category: "storage",
  description:
    "Rearvy's built-in tables for remembering things between runs: leads, seen orders, counters, a customer list. Operations: insert, upsert (by key), get (by key), find (rows matching equal-fields filter), update, delete, count. Each table holds up to 5,000 rows and each account up to 20 tables. Rows come back as items with their fields plus _rowId and _key. Use 'key' for natural ids (an email, an order number) so repeats update instead of duplicating.",
  params: [
    p.str("table", "Table name: lowercase letters, numbers and underscores, starting with a letter. It is created on first write.", { required: true, max: 40 }),
    p.oneOf("operation", ["insert", "upsert", "get", "find", "update", "delete", "count"], "What to do.", { required: true }),
    p.str("key", "insert (optional) / upsert / get: the row's unique key, e.g. {{ $json.email }}."),
    p.obj("data", "insert / upsert / update: the fields to store or change. Leave empty to store the whole incoming item."),
    p.obj("filter", "find / update / delete / count: rows whose fields equal these values, e.g. { \"status\": \"open\" }. Empty matches every row."),
    p.num("limit", "find: most rows to return. update/delete: most rows to change.", { min: 1, max: 1000, default: 100 }),
    p.str("sortBy", "find: field to sort by."),
    p.oneOf("order", ["asc", "desc"], "find: sort direction.", { default: "asc" }),
    p.num("maxItems", "At most this many input items are processed.", { min: 1, max: 200, default: 100 }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  validate: (params) => {
    const issues: string[] = [];
    if (typeof params.table === "string" && !params.table.includes("{{") && !TABLE_NAME.test(params.table)) {
      issues.push("table must be lowercase letters, numbers and underscores, starting with a letter (max 40).");
    }
    if ((params.operation === "upsert" || params.operation === "get") && !params.key) issues.push(`${params.operation} needs a key.`);
    return issues;
  },
  risk: (params): FlowRisk => (WRITES.has(String(params.operation)) || typeof params.operation !== "string" ? "write" : "read"),
  async execute(ctx: NodeContext) {
    const first = ctx.params(0);
    const operation = String(first.operation);
    const write = WRITES.has(operation);
    const dry = write && simulatedEffect(ctx);
    const maxItems = Math.min(Number(first.maxItems ?? 100), 200);
    if (ctx.items.length > maxItems) {
      throw new FlowError("limit", `Data table is set to process at most ${maxItems} items per run but received ${ctx.items.length}.`);
    }
    const out: FlowItem[] = [];
    for (let index = 0; index < ctx.items.length; index += 1) {
      if (ctx.signal.aborted) throw new FlowError("canceled", "The run was stopped.");
      const params = ctx.params(index);
      const table = String(params.table);
      if (!TABLE_NAME.test(table)) throw new FlowError("validation", `'${table.slice(0, 40)}' is not a valid table name.`);
      const source = ctx.items[index];
      const key = params.key === undefined || params.key === null || params.key === "" ? null : String(params.key);
      const data = isPlainObject(params.data) && Object.keys(params.data).length > 0 ? params.data : cloneJson(source.json);
      const filter = isPlainObject(params.filter) ? params.filter : {};
      const limit = Number(params.limit ?? 100);
      if (write) ctx.charge("tableWrites");

      if (dry) {
        out.push(derive(source, { ...source.json, simulated: true, wouldDo: { operation, table, key, data: operation === "delete" ? undefined : data, filter } }));
        continue;
      }

      switch (operation) {
        case "insert": {
          const row = await ctx.services.tables.insert(table, data, { key });
          out.push(derive(source, rowToItemJson(row)));
          break;
        }
        case "upsert": {
          if (!key) throw new FlowError("validation", "upsert needs a key.");
          const { row, created } = await ctx.services.tables.upsert(table, key, data);
          out.push(derive(source, { ...rowToItemJson(row), _created: created }));
          break;
        }
        case "get": {
          if (!key) throw new FlowError("validation", "get needs a key.");
          const row = await ctx.services.tables.get(table, key);
          if (row) out.push(derive(source, rowToItemJson(row)));
          break;
        }
        case "find": {
          const rows = await ctx.services.tables.find(table, filter, {
            limit,
            sortBy: params.sortBy ? String(params.sortBy) : undefined,
            order: params.order === "desc" ? "desc" : "asc",
          });
          for (const row of rows) out.push(derive(source, rowToItemJson(row)));
          break;
        }
        case "update": {
          const affected = await ctx.services.tables.update(table, filter, data, { limit });
          out.push(derive(source, { ...source.json, affected }));
          break;
        }
        case "delete": {
          const affected = await ctx.services.tables.remove(table, filter, { limit });
          out.push(derive(source, { ...source.json, affected }));
          break;
        }
        case "count": {
          out.push(derive(source, { ...source.json, count: await ctx.services.tables.count(table, filter) }));
          break;
        }
        default:
          throw new FlowError("validation", `Unknown table operation '${operation}'.`);
      }
    }
    return { outputs: { main: out }, simulated: dry, note: dry ? "Test run: no rows were changed." : undefined };
  },
  examples: [
    { title: "Remember a lead", parameters: { table: "leads", operation: "upsert", key: "{{ $json.email }}", data: { name: "{{ $json.name }}", status: "new" } } },
    { title: "Find open leads", parameters: { table: "leads", operation: "find", filter: { status: "new" }, sortBy: "_createdAt", order: "desc" } },
  ],
};

export const variableNode: NodeTypeDef = {
  type: "storage.variable",
  label: "Variable",
  category: "storage",
  description:
    "Reads or changes a named value that persists for this automation across runs (a counter, a last-seen timestamp, a setting). Operations: get (adds it to each item under 'target'), set, delete, increment (adds 'by'), append (adds to a list, kept to the last 100 entries). Values are also visible in expressions as {{ $vars.name }}. Each value is limited to 64 KB.",
  params: [
    p.oneOf("operation", ["get", "set", "delete", "increment", "append"], "What to do.", { required: true }),
    p.str("name", "Variable name: letters, numbers, underscore.", { required: true, max: 40 }),
    p.json("value", "set / append: the value."),
    p.num("by", "increment: amount to add.", { default: 1 }),
    p.str("target", "get: field to put the value in. Defaults to the variable's name."),
  ],
  inputs: 1,
  outputs: () => ["main"],
  validate: (params) => {
    const issues: string[] = [];
    if (typeof params.name === "string" && !params.name.includes("{{") && !/^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(params.name)) {
      issues.push("name must start with a letter or underscore and use only letters, numbers and underscores.");
    }
    return issues;
  },
  risk: (params): FlowRisk => (params.operation === "get" ? "read" : "write"),
  async execute(ctx) {
    const params = ctx.params(0);
    const operation = String(params.operation);
    const name = String(params.name);
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(name)) throw new FlowError("validation", `'${name.slice(0, 40)}' is not a valid variable name.`);
    const state = ctx.services.state;
    if (operation === "get") {
      const value = (await state.variables())[name] ?? null;
      const target = String(params.target || name);
      return { outputs: { main: ctx.items.map((item) => derive(item, { ...asRecord(item.json), [target]: value })) } };
    }
    ctx.charge("tableWrites");
    if (simulatedEffect(ctx)) {
      return { outputs: { main: ctx.items }, simulated: true, note: `Test run: would ${operation} variable '${name}'.` };
    }
    if (operation === "delete") {
      await state.deleteVariable(name);
    } else {
      const current = (await state.variables())[name];
      if (operation === "set") {
        await state.setVariable(name, params.value ?? null);
      } else if (operation === "increment") {
        const base = typeof current === "number" ? current : 0;
        await state.setVariable(name, base + Number(params.by ?? 1));
      } else {
        const list = Array.isArray(current) ? current : current === undefined || current === null ? [] : [current];
        await state.setVariable(name, [...list, params.value ?? null].slice(-100));
      }
    }
    return { outputs: { main: ctx.items } };
  },
};

export const STORAGE_NODES: NodeTypeDef[] = [tableNode, variableNode];
