import { createHash } from "node:crypto";

import { FlowDate } from "../datetime";
import { stringify } from "../expr";
import { isBlockedKey, isPlainObject, toJsonValue } from "../json";
import type { NodeContext } from "../node-types";
import { FlowError, type FlowItem } from "../types";

/** Builds an output item that remembers which input item it came from. */
export function derive(source: FlowItem | undefined, json: Record<string, unknown>): FlowItem {
  return source?.lineage ? { json, lineage: { ...source.lineage } } : { json };
}

export function itemsOf(json: Array<Record<string, unknown>>): FlowItem[] {
  return json.map((entry) => ({ json: entry }));
}

export function asRecord(value: unknown): Record<string, unknown> {
  return isPlainObject(value) ? value : { value: value ?? null };
}

export function asList<T = unknown>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value === undefined || value === null || value === "") return [];
  return [value as T];
}

/** Reads `a.b[0].c` style paths without ever touching prototypes. */
export function getPath(root: unknown, path: string): unknown {
  if (!path) return root;
  let current: unknown = root;
  const segments = path.replace(/\[(\d+)\]/g, ".$1").split(".").filter((s) => s !== "");
  for (const segment of segments) {
    if (current === null || current === undefined || isBlockedKey(segment)) return undefined;
    if (Array.isArray(current)) {
      const index = Number(segment);
      current = Number.isInteger(index) ? current[index] : undefined;
    } else if (typeof current === "object") {
      current = Object.prototype.hasOwnProperty.call(current, segment)
        ? (current as Record<string, unknown>)[segment]
        : undefined;
    } else {
      return undefined;
    }
  }
  return current;
}

/** Sets a nested value on an object, creating objects along the way. */
export function setPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const segments = path.replace(/\[(\d+)\]/g, ".$1").split(".").filter((s) => s !== "");
  if (segments.length === 0) throw new FlowError("node", "A field name is required.");
  if (segments.some(isBlockedKey)) throw new FlowError("node", `Field name '${path}' is not allowed.`);
  let current: Record<string, unknown> = target;
  segments.slice(0, -1).forEach((segment) => {
    const existing = current[segment];
    if (!isPlainObject(existing)) current[segment] = {};
    current = current[segment] as Record<string, unknown>;
  });
  current[segments[segments.length - 1]] = value;
}

export function removePath(target: Record<string, unknown>, path: string): void {
  const segments = path.replace(/\[(\d+)\]/g, ".$1").split(".").filter((s) => s !== "");
  if (segments.length === 0 || segments.some(isBlockedKey)) return;
  let current: unknown = target;
  for (const segment of segments.slice(0, -1)) {
    if (!isPlainObject(current)) return;
    current = current[segment];
  }
  if (isPlainObject(current)) delete current[segments[segments.length - 1]];
}

export function cloneJson<T>(value: T): T {
  return structuredClone(value);
}

export function toText(value: unknown): string {
  return stringify(value);
}

export function toNumberStrict(value: unknown, what: string): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value.replace(/,/g, ""));
    if (Number.isFinite(n)) return n;
  }
  if (typeof value === "boolean") return value ? 1 : 0;
  throw new FlowError("node", `${what} must be a number (got ${value === null ? "null" : typeof value === "string" ? `"${value.slice(0, 30)}"` : typeof value}).`);
}

export function toDateStrict(value: unknown, zone: string, what = "value"): FlowDate {
  const date = FlowDate.from(value, zone);
  if (!date) throw new FlowError("node", `${what} is not a recognizable date: ${stringify(value).slice(0, 60)}`);
  return date;
}

/** Stable ordering for sorting mixed values: numbers, then dates, then text. */
export function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : 1;
  if (b === null || b === undefined) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  const na = typeof a === "string" && a.trim() !== "" ? Number(a) : Number.NaN;
  const nb = typeof b === "string" && b.trim() !== "" ? Number(b) : Number.NaN;
  if (typeof a === "number" && !Number.isNaN(nb)) return a - nb;
  if (typeof b === "number" && !Number.isNaN(na)) return na - b;
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
  const sa = stringify(a);
  const sb = stringify(b);
  return sa.localeCompare(sb, undefined, { numeric: true, sensitivity: "base" });
}

export function hashKey(value: unknown): string {
  return createHash("sha256").update(stringify(toJsonValue(value))).digest("hex").slice(0, 24);
}

export type MappedItems = { main: FlowItem[]; error: FlowItem[] };

/**
 * Runs `fn` for each input item. When the node is configured to continue on
 * error, a failing item is reported instead of failing the whole node.
 */
export async function mapItems(
  ctx: NodeContext,
  fn: (item: FlowItem, index: number) => Promise<FlowItem | FlowItem[] | null> | FlowItem | FlowItem[] | null
): Promise<MappedItems> {
  const onError = ctx.node.settings?.onError ?? "stop";
  const out: MappedItems = { main: [], error: [] };
  for (let index = 0; index < ctx.items.length; index += 1) {
    if (ctx.signal.aborted) throw new FlowError("canceled", "The run was stopped.");
    const item = ctx.items[index];
    try {
      const result = await fn(item, index);
      if (result === null) continue;
      if (Array.isArray(result)) out.main.push(...result);
      else out.main.push(result);
    } catch (error) {
      if (onError === "stop" || (error instanceof FlowError && error.code === "limit")) throw error;
      const message = error instanceof Error ? error.message : String(error);
      const failed = derive(item, { ...item.json, _error: { message: message.slice(0, 300), node: ctx.node.name } });
      if (onError === "error_output") out.error.push(failed);
      else out.main.push(failed);
    }
  }
  return out;
}

export function toOutputs(mapped: MappedItems, ctx: NodeContext): Record<string, FlowItem[]> {
  return ctx.node.settings?.onError === "error_output"
    ? { main: mapped.main, error: mapped.error }
    : { main: mapped.main };
}

/** Test runs describe side effects instead of performing them. */
export function simulatedEffect(ctx: NodeContext): boolean {
  return ctx.run.dryRun;
}

export function secretNamesIn(value: unknown, out = new Set<string>(), depth = 0): Set<string> {
  if (depth > 24) return out;
  if (typeof value === "string") {
    for (const match of value.matchAll(/\$secrets\.([A-Za-z_][A-Za-z0-9_]{0,63})/g)) out.add(match[1]);
    for (const match of value.matchAll(/\$secrets\[['"]([A-Za-z_][A-Za-z0-9_]{0,63})['"]\]/g)) out.add(match[1]);
  } else if (Array.isArray(value)) {
    value.forEach((entry) => secretNamesIn(entry, out, depth + 1));
  } else if (value && typeof value === "object") {
    Object.values(value as Record<string, unknown>).forEach((entry) => secretNamesIn(entry, out, depth + 1));
  }
  return out;
}

/** Replaces any secret value that appears in output with a placeholder. */
export function maskSecretValues<T>(value: T, secrets: string[]): T {
  const usable = secrets.filter((s) => s.length >= 4);
  if (usable.length === 0) return value;
  const text = JSON.stringify(value);
  if (text === undefined) return value;
  let masked = text;
  for (const secret of usable) {
    const encoded = JSON.stringify(secret).slice(1, -1);
    masked = masked.split(encoded).join("[secret]");
  }
  return masked === text ? value : (JSON.parse(masked) as T);
}
