import { FlowDate } from "../datetime";
import { FLOW_LIMITS } from "../limits";
import { isPlainObject } from "../json";
import type { NodeTypeDef } from "../node-types";
import { p } from "../params";
import { FlowError, type FlowItem } from "../types";
import {
  asList,
  cloneJson,
  compareValues,
  derive,
  getPath,
  hashKey,
  mapItems,
  removePath,
  setPath,
  simulatedEffect,
  toNumberStrict,
  toOutputs,
  toText,
} from "./helpers";

function castValue(value: unknown, type: string, zone: string): unknown {
  if (value === undefined) return null;
  switch (type) {
    case "string": return toText(value);
    case "number": return toNumberStrict(value, "Value");
    case "boolean": {
      if (typeof value === "boolean") return value;
      const t = toText(value).trim().toLowerCase();
      if (["true", "1", "yes", "y", "on"].includes(t)) return true;
      if (["false", "0", "no", "n", "off", ""].includes(t)) return false;
      throw new FlowError("node", `Cannot read "${t.slice(0, 30)}" as true or false.`);
    }
    case "json":
      if (typeof value === "string") {
        try { return JSON.parse(value); } catch { throw new FlowError("node", "The value is not valid JSON."); }
      }
      return value;
    case "array":
      if (typeof value === "string") {
        const trimmed = value.trim();
        if (trimmed.startsWith("[")) {
          try { return JSON.parse(trimmed); } catch { /* fall through to split */ }
        }
        return trimmed === "" ? [] : trimmed.split(",").map((s) => s.trim());
      }
      return asList(value);
    case "date": {
      const date = FlowDate.from(value, zone);
      if (!date) throw new FlowError("node", `Cannot read "${toText(value).slice(0, 40)}" as a date.`);
      return date.toISO();
    }
    default: return value;
  }
}

export const setNode: NodeTypeDef = {
  type: "data.set",
  label: "Edit fields",
  category: "data",
  description:
    "Adds or changes fields on each item. Each field has a name (dot paths like customer.email work), a value (use {{ expressions }} to compute it) and an optional type to convert to. Set keepOnlySet to drop every other field.",
  params: [
    p.list(
      "fields",
      "Fields to set.",
      p.obj("field", "One field", [
        p.str("name", "Field name or dot path.", { required: true }),
        p.json("value", "Value, or an expression such as {{ $json.price * 1.2 }}."),
        p.oneOf("type", ["auto", "string", "number", "boolean", "json", "array", "date"], "Convert the value to this type.", { default: "auto" }),
      ]),
      { required: true, min: 1, max: 60 }
    ),
    p.bool("keepOnlySet", "Drop all fields except the ones set here.", { default: false }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    const mapped = await mapItems(ctx, (item, index) => {
      const params = ctx.params(index);
      const base = params.keepOnlySet === true ? {} : cloneJson(item.json);
      for (const field of (params.fields ?? []) as Array<{ name: string; value?: unknown; type?: string }>) {
        setPath(base, field.name, castValue(field.value, field.type ?? "auto", ctx.run.timezone));
      }
      return derive(item, base);
    });
    return { outputs: toOutputs(mapped, ctx) };
  },
  examples: [
    {
      title: "Add a computed total",
      parameters: { fields: [{ name: "total", value: "{{ $json.price * $json.qty }}", type: "number" }] },
    },
  ],
};

export const renameNode: NodeTypeDef = {
  type: "data.rename",
  label: "Rename fields",
  category: "data",
  description: "Renames fields on each item. A field that does not exist is skipped.",
  params: [
    p.list("renames", "Renames to apply.", p.obj("rename", "One rename", [
      p.str("from", "Existing field name or dot path.", { required: true }),
      p.str("to", "New field name or dot path.", { required: true }),
    ]), { required: true, min: 1, max: 60 }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    const renames = (ctx.params(0).renames ?? []) as Array<{ from: string; to: string }>;
    const out = ctx.items.map((item) => {
      const json = cloneJson(item.json);
      for (const { from, to } of renames) {
        const value = getPath(json, from);
        if (value === undefined) continue;
        removePath(json, from);
        setPath(json, to, value);
      }
      return derive(item, json);
    });
    return { outputs: { main: out } };
  },
};

export const removeNode: NodeTypeDef = {
  type: "data.remove",
  label: "Keep or remove fields",
  category: "data",
  description: "Removes the listed fields from each item, or keeps only the listed fields.",
  params: [
    p.oneOf("mode", ["remove", "keep"], "remove: drop the listed fields. keep: drop everything else.", { default: "remove" }),
    p.list("fields", "Field names or dot paths.", p.str("field", "A field"), { required: true, min: 1, max: 100 }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    const params = ctx.params(0);
    const fields = (params.fields ?? []) as string[];
    const out = ctx.items.map((item) => {
      if (params.mode === "keep") {
        const kept: Record<string, unknown> = {};
        for (const field of fields) {
          const value = getPath(item.json, field);
          if (value !== undefined) setPath(kept, field, cloneJson(value));
        }
        return derive(item, kept);
      }
      const json = cloneJson(item.json);
      fields.forEach((field) => removePath(json, field));
      return derive(item, json);
    });
    return { outputs: { main: out } };
  },
};

export const sortNode: NodeTypeDef = {
  type: "data.sort",
  label: "Sort",
  category: "data",
  description: "Sorts items by one or more fields (numbers sort numerically, text alphabetically, empty values last).",
  params: [
    p.list("by", "Sort keys in priority order.", p.obj("key", "One sort key", [
      p.str("field", "Field name or dot path.", { required: true }),
      p.oneOf("order", ["asc", "desc"], "Direction.", { default: "asc" }),
    ]), { required: true, min: 1, max: 5 }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    const by = (ctx.params(0).by ?? []) as Array<{ field: string; order?: string }>;
    const sorted = [...ctx.items].sort((a, b) => {
      for (const key of by) {
        const diff = compareValues(getPath(a.json, key.field), getPath(b.json, key.field));
        if (diff !== 0) return key.order === "desc" ? -diff : diff;
      }
      return 0;
    });
    return { outputs: { main: sorted } };
  },
};

export const limitNode: NodeTypeDef = {
  type: "data.limit",
  label: "Limit",
  category: "data",
  description: "Keeps only the first (or last) N items.",
  params: [
    p.num("maxItems", "How many items to keep.", { required: true, min: 0, max: FLOW_LIMITS.maxItemsPerNode }),
    p.oneOf("from", ["first", "last"], "Keep the first or the last items.", { default: "first" }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    const params = ctx.params(0);
    const n = Math.max(0, Math.trunc(Number(params.maxItems)));
    return { outputs: { main: params.from === "last" ? ctx.items.slice(Math.max(0, ctx.items.length - n)) : ctx.items.slice(0, n) } };
  },
};

export const dedupeNode: NodeTypeDef = {
  type: "data.dedupe",
  label: "Remove duplicates",
  category: "data",
  description:
    "Removes duplicate items. 'within_run' compares items in this run. 'across_runs' remembers what earlier runs already saw (up to 5,000 keys per node), so a scheduled automation only processes NEW items; test runs read the memory but never update it. Compare on chosen fields, or on the whole item when none are given.",
  params: [
    p.oneOf("mode", ["within_run", "across_runs"], "Where to look for duplicates.", { default: "within_run" }),
    p.list("fields", "Fields that identify an item, e.g. [\"id\"]. Empty means the whole item.", p.str("field", "A field"), { default: [] }),
    p.str("memoryName", "For across_runs: a name for this memory. Defaults to the node's name.", { max: 80 }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  risk: (params) => (params.mode === "across_runs" ? "write" : "read"),
  async execute(ctx) {
    const params = ctx.params(0);
    const fields = (params.fields ?? []) as string[];
    const keyOf = (item: FlowItem) =>
      hashKey(fields.length > 0 ? fields.map((f) => getPath(item.json, f)) : item.json);
    const keys = ctx.items.map(keyOf);
    const seenHere = new Set<string>();
    let remembered: boolean[] = keys.map(() => false);
    const scope = String(params.memoryName || ctx.node.name);
    if (params.mode === "across_runs") remembered = await ctx.services.state.seen(scope, keys);
    const fresh: FlowItem[] = [];
    const newKeys: string[] = [];
    ctx.items.forEach((item, i) => {
      if (seenHere.has(keys[i]) || remembered[i]) return;
      seenHere.add(keys[i]);
      fresh.push(item);
      newKeys.push(keys[i]);
    });
    let simulated = false;
    if (params.mode === "across_runs") {
      if (simulatedEffect(ctx)) simulated = true;
      else if (newKeys.length > 0) await ctx.services.state.remember(scope, newKeys);
    }
    return {
      outputs: { main: fresh },
      simulated,
      note: `${fresh.length} new, ${ctx.items.length - fresh.length} already seen${simulated ? " (memory not updated in a test run)" : ""}`,
    };
  },
  examples: [{ title: "Only new orders", parameters: { mode: "across_runs", fields: ["id"] } }],
};

export const aggregateNode: NodeTypeDef = {
  type: "data.aggregate",
  label: "Combine items into one",
  category: "data",
  description:
    "Collapses all items into a single item. With no fields it produces { <outputField>: [every item's data] }. With fields it produces one list per field, e.g. fields [\"email\"] gives { email: [\"a@x.com\", \"b@x.com\"] }.",
  params: [
    p.list("fields", "Fields to collect into lists. Empty collects whole items.", p.str("field", "A field"), { default: [] }),
    p.str("outputField", "Name of the list when no fields are given.", { default: "data" }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    const params = ctx.params(0);
    const fields = (params.fields ?? []) as string[];
    const json: Record<string, unknown> = {};
    if (fields.length === 0) {
      json[String(params.outputField || "data")] = ctx.items.map((item) => item.json);
    } else {
      for (const field of fields) setPath(json, field, ctx.items.map((item) => getPath(item.json, field) ?? null));
    }
    return { outputs: { main: [{ json }] } };
  },
};

export const splitOutNode: NodeTypeDef = {
  type: "data.split_out",
  label: "Split list into items",
  category: "data",
  description:
    "Turns a list field into one item per element. Object elements become the item's fields; other elements go in destinationField (default: the same field name). includeOtherFields keeps the rest of the original item on each new item.",
  params: [
    p.str("field", "Field holding the list, e.g. \"orders\" or \"data.rows\".", { required: true }),
    p.str("destinationField", "Where to put non-object elements. Defaults to the field name."),
    p.bool("includeOtherFields", "Copy the original item's other fields onto each new item.", { default: false }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    const out: FlowItem[] = [];
    ctx.items.forEach((item, index) => {
      const params = ctx.params(index);
      const field = String(params.field);
      const list = getPath(item.json, field);
      if (list === undefined || list === null) return;
      const elements = Array.isArray(list) ? list : [list];
      const destination = String(params.destinationField || field.split(".").pop() || "value");
      const others = params.includeOtherFields === true ? cloneJson(item.json) : {};
      if (params.includeOtherFields === true) removePath(others, field);
      for (const element of elements) {
        out.push(derive(item, isPlainObject(element) ? { ...others, ...cloneJson(element) } : { ...others, [destination]: element }));
      }
    });
    return { outputs: { main: out } };
  },
};

type Aggregation = { field?: string; op: string; as?: string };

export const summarizeNode: NodeTypeDef = {
  type: "data.summarize",
  label: "Summarize (group and total)",
  category: "data",
  description:
    "Groups items by one or more fields and calculates totals per group (like a pivot table). Operations: count, sum, avg, min, max, first, last, concat, unique. With no groupBy it summarizes all items into one.",
  params: [
    p.list("groupBy", "Fields to group by. Empty means one group.", p.str("field", "A field"), { default: [] }),
    p.list("aggregations", "What to calculate.", p.obj("aggregation", "One calculation", [
      p.str("field", "Field to calculate over (not needed for count)."),
      p.oneOf("op", ["count", "sum", "avg", "min", "max", "first", "last", "concat", "unique"], "Calculation.", { required: true }),
      p.str("as", "Name of the result field. Defaults to op_field."),
    ]), { required: true, min: 1, max: 20 }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    const params = ctx.params(0);
    const groupBy = (params.groupBy ?? []) as string[];
    const aggs = (params.aggregations ?? []) as Aggregation[];
    const groups = new Map<string, { keys: Record<string, unknown>; items: FlowItem[] }>();
    for (const item of ctx.items) {
      const keys = Object.fromEntries(groupBy.map((f) => [f, getPath(item.json, f) ?? null]));
      const id = JSON.stringify(Object.values(keys));
      const group = groups.get(id) ?? { keys, items: [] };
      group.items.push(item);
      groups.set(id, group);
    }
    if (groups.size === 0 && groupBy.length === 0) groups.set("[]", { keys: {}, items: [] });
    const out: FlowItem[] = [];
    for (const { keys, items } of groups.values()) {
      const json: Record<string, unknown> = { ...keys };
      for (const agg of aggs) {
        const values = agg.field ? items.map((i) => getPath(i.json, agg.field as string)) : items.map((i) => i.json);
        const numbers = values.map((v) => (typeof v === "number" ? v : Number(v))).filter((n) => Number.isFinite(n));
        const name = agg.as || (agg.field ? `${agg.op}_${agg.field.replace(/\./g, "_")}` : agg.op);
        switch (agg.op) {
          case "count": json[name] = items.length; break;
          case "sum": json[name] = numbers.reduce((a, b) => a + b, 0); break;
          case "avg": json[name] = numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : null; break;
          case "min": json[name] = numbers.length ? Math.min(...numbers) : null; break;
          case "max": json[name] = numbers.length ? Math.max(...numbers) : null; break;
          case "first": json[name] = values[0] ?? null; break;
          case "last": json[name] = values[values.length - 1] ?? null; break;
          case "concat": json[name] = values.map(toText).join(", "); break;
          case "unique": json[name] = Array.from(new Set(values.map((v) => JSON.stringify(v)))).map((v) => JSON.parse(v as string)); break;
          default: throw new FlowError("node", `Unknown summarize operation '${agg.op}'.`);
        }
      }
      out.push({ json });
    }
    return { outputs: { main: out } };
  },
};

export const compareNode: NodeTypeDef = {
  type: "data.compare",
  label: "Compare two lists",
  category: "data",
  description:
    "Compares input 0 (A) with input 1 (B) by a key field. Outputs: only_a (in A not B), only_b (in B not A), different (same key, changed data: { key, a, b, changedFields }), same (identical).",
  params: [
    p.str("key", "Field that identifies an item in both lists, e.g. \"id\".", { required: true }),
    p.list("ignoreFields", "Fields to ignore when deciding whether two items differ.", p.str("field", "A field"), { default: [] }),
  ],
  inputs: 2,
  outputs: () => ["only_a", "only_b", "different", "same"],
  async execute(ctx) {
    const params = ctx.params(0);
    const key = String(params.key);
    const ignore = new Set((params.ignoreFields ?? []) as string[]);
    const a = ctx.inputs[0] ?? [];
    const b = ctx.inputs[1] ?? [];
    const bByKey = new Map(b.map((item) => [toText(getPath(item.json, key)), item]));
    const seen = new Set<string>();
    const out: Record<string, FlowItem[]> = { only_a: [], only_b: [], different: [], same: [] };
    for (const item of a) {
      const k = toText(getPath(item.json, key));
      const other = bByKey.get(k);
      if (!other) { out.only_a.push(item); continue; }
      seen.add(k);
      const fields = new Set([...Object.keys(item.json), ...Object.keys(other.json)]);
      const changed = [...fields].filter((f) => !ignore.has(f) && JSON.stringify(item.json[f]) !== JSON.stringify(other.json[f]));
      if (changed.length === 0) out.same.push(item);
      else out.different.push(derive(item, { key: k, a: item.json, b: other.json, changedFields: changed }));
    }
    for (const item of b) if (!seen.has(toText(getPath(item.json, key)))) out.only_b.push(item);
    return { outputs: out, note: `${out.only_a.length} only in A, ${out.only_b.length} only in B, ${out.different.length} changed, ${out.same.length} same` };
  },
};

export const chunkNode: NodeTypeDef = {
  type: "data.chunk",
  label: "Split into batches",
  category: "data",
  description: "Groups items into batches of a fixed size. Each output item is { batch: <number from 1>, items: [ ... ] }. Combine with Split list into items downstream if you need item-level work per batch.",
  params: [p.num("size", "Items per batch.", { required: true, min: 1, max: 500 })],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    const size = Math.max(1, Math.trunc(Number(ctx.params(0).size)));
    const out: FlowItem[] = [];
    for (let i = 0; i < ctx.items.length; i += size) {
      out.push({ json: { batch: out.length + 1, items: ctx.items.slice(i, i + size).map((item) => item.json) } });
    }
    return { outputs: { main: out } };
  },
};

export const DATA_BASIC_NODES: NodeTypeDef[] = [
  setNode,
  renameNode,
  removeNode,
  sortNode,
  limitNode,
  dedupeNode,
  aggregateNode,
  splitOutNode,
  summarizeNode,
  compareNode,
  chunkNode,
];
