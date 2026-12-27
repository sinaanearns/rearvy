import { createHash } from "node:crypto";

import { FlowDate, normalizeUnit, type DateDuration } from "../datetime";
import { isBlockedKey, toJsonValue } from "../json";
import { FLOW_LIMITS } from "../limits";
import type { Ast } from "./parse";

export class ExpressionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExpressionError";
  }
}

/** A named group of constants and functions, e.g. `Math`. */
class Namespace {
  constructor(
    readonly name: string,
    readonly members: Record<string, unknown>,
    readonly call?: (...args: unknown[]) => unknown
  ) {}
}

const trusted = new WeakSet<object>();
export function trustFunction<T extends (...args: never[]) => unknown>(fn: T): T {
  trusted.add(fn);
  return fn;
}

type Lambda = (...args: unknown[]) => unknown;
type Runtime = { steps: number; depth: number };
type Frame = { vars: Map<string, unknown>; parent: Frame | null };

export type ExprScope = Record<string, unknown>;

const MAX_ARRAY = 20_000;

function fail(message: string): never {
  throw new ExpressionError(message);
}

export function describeType(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (Array.isArray(value)) return "array";
  if (value instanceof FlowDate) return "date";
  if (value instanceof RegExp) return "regex";
  return typeof value;
}

export function stringify(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof FlowDate) return value.toISO();
  if (value instanceof RegExp) return `/${value.source}/${value.flags}`;
  try {
    const text = JSON.stringify(toJsonValue(value));
    return text.length > FLOW_LIMITS.maxStringBytes ? text.slice(0, FLOW_LIMITS.maxStringBytes) : text;
  } catch {
    return "";
  }
}

function checkString(text: string): string {
  if (text.length > FLOW_LIMITS.maxStringBytes) fail("String is too large.");
  return text;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a instanceof FlowDate && b instanceof FlowDate) return a.ms === b.ms;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((entry, index) => deepEqual(entry, b[index]));
  }
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    const ak = Object.keys(a as object);
    const bk = Object.keys(b as object);
    return (
      ak.length === bk.length &&
      ak.every((key) => deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
    );
  }
  return false;
}

function looseEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  if (typeof a === "object" || typeof b === "object") return deepEqual(a, b);
  return a == b;
}

function toNumber(value: unknown, what = "value"): number {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (!Number.isNaN(n)) return n;
  }
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof FlowDate) return value.ms;
  return fail(`Expected a number for ${what} but got ${describeType(value)}.`);
}

function compareValues(a: unknown, b: unknown): number {
  if (a instanceof FlowDate) a = a.ms;
  if (b instanceof FlowDate) b = b.ms;
  if (typeof a === "number" && typeof b === "number") return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb) && a !== null && b !== null && a !== "" && b !== "") {
    return na < nb ? -1 : na > nb ? 1 : 0;
  }
  const sa = stringify(a);
  const sb = stringify(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

/** Rejects patterns whose shape invites catastrophic backtracking. */
export function assertSafeRegex(pattern: string, flags = ""): void {
  if (pattern.length > 300) fail("Regular expression is too long.");
  if (!/^[gimsuy]*$/.test(flags)) fail("Unsupported regular expression flags.");
  const stack: boolean[] = [];
  let escaped = false;
  let inClass = false;
  let lastClosedHadQuantifier = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (escaped) { escaped = false; lastClosedHadQuantifier = false; continue; }
    if (ch === "\\") { escaped = true; continue; }
    if (inClass) { if (ch === "]") inClass = false; continue; }
    if (ch === "[") { inClass = true; continue; }
    if (ch === "(") { stack.push(false); lastClosedHadQuantifier = false; continue; }
    if (ch === ")") {
      lastClosedHadQuantifier = stack.pop() ?? false;
      continue;
    }
    const isQuantifier = ch === "*" || ch === "+" || (ch === "{" && /^\{\d+,\d*\}/.test(pattern.slice(i)));
    if (isQuantifier) {
      if (lastClosedHadQuantifier) fail("Regular expression is too complex (nested repetition).");
      if (stack.length > 0) stack[stack.length - 1] = true;
      lastClosedHadQuantifier = false;
      continue;
    }
    if (ch !== "?") lastClosedHadQuantifier = false;
  }
  try {
    new RegExp(pattern, flags);
  } catch (error) {
    fail(`Invalid regular expression: ${error instanceof Error ? error.message : "syntax error"}`);
  }
}

export function safeRegExp(pattern: string, flags = ""): RegExp {
  assertSafeRegex(pattern, flags);
  return new RegExp(pattern, flags);
}

function limitedInput(text: string): string {
  if (text.length > 200_000) fail("Text is too large for a regular expression.");
  return text;
}

function asRegExp(value: unknown, flags = ""): RegExp {
  if (value instanceof RegExp) {
    assertSafeRegex(value.source, value.flags);
    return value;
  }
  if (typeof value === "string") return safeRegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags);
  return fail("Expected a string or regular expression.");
}

function asLambda(value: unknown, method: string): Lambda {
  if (typeof value !== "function" || !trusted.has(value)) {
    return fail(`${method}() needs a function such as x => x.id.`);
  }
  return value as Lambda;
}

function asDate(value: unknown, zone = "UTC"): FlowDate {
  const date = FlowDate.from(value, zone);
  if (!date) fail(`Cannot read '${stringify(value).slice(0, 40)}' as a date.`);
  return date;
}

function pathGet(root: unknown, path: string): unknown {
  let current: unknown = root;
  for (const segment of path.split(".").filter(Boolean)) {
    if (current === null || current === undefined) return undefined;
    if (isBlockedKey(segment)) return undefined;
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

function keyed(value: unknown, keyOrFn: unknown, method: string): unknown {
  if (typeof keyOrFn === "function") return asLambda(keyOrFn, method)(value);
  if (typeof keyOrFn === "string") return pathGet(value, keyOrFn);
  return fail(`${method}() needs a field name or function.`);
}

function titleCase(text: string) {
  return text.replace(/\w\S*/g, (word) => word[0].toUpperCase() + word.slice(1).toLowerCase());
}

const stringMethods: Record<string, (s: string, args: unknown[]) => unknown> = {
  toLowerCase: (s) => s.toLowerCase(),
  toUpperCase: (s) => s.toUpperCase(),
  toTitleCase: (s) => titleCase(s),
  toSentenceCase: (s) => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s),
  toSnakeCase: (s) => s.trim().replace(/[^A-Za-z0-9]+/g, "_").replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase().replace(/^_+|_+$/g, ""),
  trim: (s) => s.trim(),
  trimStart: (s) => s.trimStart(),
  trimEnd: (s) => s.trimEnd(),
  includes: (s, [x]) => s.includes(stringify(x)),
  startsWith: (s, [x]) => s.startsWith(stringify(x)),
  endsWith: (s, [x]) => s.endsWith(stringify(x)),
  indexOf: (s, [x]) => s.indexOf(stringify(x)),
  lastIndexOf: (s, [x]) => s.lastIndexOf(stringify(x)),
  slice: (s, [a, b]) => s.slice(a === undefined ? undefined : toNumber(a), b === undefined ? undefined : toNumber(b)),
  substring: (s, [a, b]) => s.substring(toNumber(a ?? 0), b === undefined ? undefined : toNumber(b)),
  charAt: (s, [i]) => s.charAt(toNumber(i ?? 0)),
  at: (s, [i]) => s.at(toNumber(i ?? 0)),
  padStart: (s, [n, f]) => checkString(s.padStart(Math.min(toNumber(n), 100_000), f === undefined ? " " : stringify(f))),
  padEnd: (s, [n, f]) => checkString(s.padEnd(Math.min(toNumber(n), 100_000), f === undefined ? " " : stringify(f))),
  repeat: (s, [n]) => {
    const count = toNumber(n);
    if (count < 0 || s.length * count > FLOW_LIMITS.maxStringBytes) fail("Repeat count is too large.");
    return s.repeat(count);
  },
  concat: (s, args) => checkString(s + args.map(stringify).join("")),
  split: (s, [sep, limit]) => {
    const lim = limit === undefined ? MAX_ARRAY : Math.min(toNumber(limit), MAX_ARRAY);
    if (sep instanceof RegExp) return limitedInput(s).split(asRegExp(sep), lim);
    return s.split(sep === undefined ? (undefined as unknown as string) : stringify(sep), lim);
  },
  replace: (s, [pattern, replacement]) => {
    const repl = typeof replacement === "function" ? asLambda(replacement, "replace") : stringify(replacement);
    const re = pattern instanceof RegExp ? asRegExp(pattern) : null;
    const target = re ? limitedInput(s) : s;
    if (re) return checkString(target.replace(re, repl as string));
    return checkString(target.replace(stringify(pattern), repl as string));
  },
  replaceAll: (s, [pattern, replacement]) => {
    const repl = typeof replacement === "function" ? asLambda(replacement, "replaceAll") : stringify(replacement);
    if (pattern instanceof RegExp) {
      if (!pattern.global) fail("replaceAll() needs a regular expression with the g flag.");
      return checkString(limitedInput(s).replace(asRegExp(pattern), repl as string));
    }
    return checkString(s.split(stringify(pattern)).join(typeof repl === "string" ? repl : ""));
  },
  match: (s, [pattern]) => {
    const re = asRegExp(pattern);
    const m = limitedInput(s).match(re);
    return m ? Array.from(m) : null;
  },
  matchAll: (s, [pattern]) => {
    const re = asRegExp(pattern, "g");
    const flags = re.flags.includes("g") ? re.flags : `${re.flags}g`;
    return Array.from(limitedInput(s).matchAll(new RegExp(re.source, flags)), (m) => Array.from(m)).slice(0, MAX_ARRAY);
  },
  search: (s, [pattern]) => limitedInput(s).search(asRegExp(pattern)),
  toNumber: (s) => toNumber(s),
  toBoolean: (s) => ["true", "1", "yes", "y", "on"].includes(s.trim().toLowerCase()),
  toDate: (s, [zone]) => asDate(s, zone === undefined ? "UTC" : stringify(zone)),
  isEmpty: (s) => s.length === 0,
  isNotEmpty: (s) => s.length > 0,
  isNumeric: (s) => s.trim() !== "" && !Number.isNaN(Number(s)),
  extractEmail: (s) => /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(s)?.[0] ?? null,
  extractUrl: (s) => /https?:\/\/[^\s<>"')]+/.exec(s)?.[0] ?? null,
  extractDomain: (s) => {
    try { return new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`).hostname; } catch { return null; }
  },
  stripTags: (s) => s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(),
  removeMarkdown: (s) => s.replace(/[*_`~#>]+/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").trim(),
  base64Encode: (s) => Buffer.from(s, "utf8").toString("base64"),
  base64Decode: (s) => Buffer.from(s, "base64").toString("utf8"),
  urlEncode: (s) => encodeURIComponent(s),
  urlDecode: (s) => decodeURIComponent(s),
  hash: (s, [algo]) => {
    const name = algo === undefined ? "sha256" : stringify(algo).toLowerCase();
    if (!["md5", "sha1", "sha256", "sha512"].includes(name)) fail("hash() supports md5, sha1, sha256 and sha512.");
    return createHash(name).update(s).digest("hex");
  },
  parseJson: (s) => {
    try { return JSON.parse(s); } catch { return fail("The text is not valid JSON."); }
  },
  toString: (s: string) => s,
  length: (s: string) => s.length,
};

function isRecordLike(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    !(value instanceof FlowDate) && !(value instanceof RegExp);
}

function numericValues(list: unknown[]): number[] {
  return list.filter((v) => typeof v === "number" || (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v)))).map(Number);
}

const arrayMethods: Record<string, (a: unknown[], args: unknown[]) => unknown> = {
  includes: (a, [x]) => a.some((entry) => deepEqual(entry, x)),
  indexOf: (a, [x]) => a.findIndex((entry) => deepEqual(entry, x)),
  join: (a, [sep]) => checkString(a.map(stringify).join(sep === undefined ? "," : stringify(sep))),
  slice: (a, [x, y]) => a.slice(x === undefined ? undefined : toNumber(x), y === undefined ? undefined : toNumber(y)),
  concat: (a, args) => a.concat(...args.map((arg) => (Array.isArray(arg) ? arg : [arg]))).slice(0, MAX_ARRAY),
  at: (a, [i]) => a.at(toNumber(i ?? 0)),
  reverse: (a) => [...a].reverse(),
  first: (a) => a[0],
  last: (a) => a[a.length - 1],
  isEmpty: (a) => a.length === 0,
  isNotEmpty: (a) => a.length > 0,
  compact: (a) => a.filter((v) => v !== null && v !== undefined && v !== "" && !(typeof v === "number" && Number.isNaN(v))),
  unique: (a) => {
    const seen = new Set<string>();
    return a.filter((v) => {
      const key = typeof v === "object" ? `o:${stringify(v)}` : `${typeof v}:${String(v)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  },
  sum: (a) => numericValues(a).reduce((x, y) => x + y, 0),
  average: (a) => {
    const n = numericValues(a);
    return n.length ? n.reduce((x, y) => x + y, 0) / n.length : null;
  },
  min: (a) => { const n = numericValues(a); return n.length ? Math.min(...n) : null; },
  max: (a) => { const n = numericValues(a); return n.length ? Math.max(...n) : null; },
  flat: (a, [depth]) => a.flat(depth === undefined ? 1 : Math.min(toNumber(depth), 5)).slice(0, MAX_ARRAY),
  chunk: (a, [n]) => {
    const size = Math.max(1, Math.floor(toNumber(n)));
    const out: unknown[][] = [];
    for (let i = 0; i < a.length; i += size) out.push(a.slice(i, i + size));
    return out;
  },
  pluck: (a, keys) => a.map((entry) => (keys.length === 1 ? pathGet(entry, stringify(keys[0])) : Object.fromEntries(keys.map((k) => [stringify(k), pathGet(entry, stringify(k))])))),
  map: (a, [fn]) => { const f = asLambda(fn, "map"); return a.map((v, i) => f(v, i)); },
  filter: (a, [fn]) => { const f = asLambda(fn, "filter"); return a.filter((v, i) => Boolean(f(v, i))); },
  find: (a, [fn]) => { const f = asLambda(fn, "find"); return a.find((v, i) => Boolean(f(v, i))); },
  findIndex: (a, [fn]) => { const f = asLambda(fn, "findIndex"); return a.findIndex((v, i) => Boolean(f(v, i))); },
  some: (a, [fn]) => { const f = asLambda(fn, "some"); return a.some((v, i) => Boolean(f(v, i))); },
  every: (a, [fn]) => { const f = asLambda(fn, "every"); return a.every((v, i) => Boolean(f(v, i))); },
  flatMap: (a, [fn]) => { const f = asLambda(fn, "flatMap"); return a.flatMap((v, i) => f(v, i) as unknown[]).slice(0, MAX_ARRAY); },
  reduce: (a, [fn, init]) => {
    const f = asLambda(fn, "reduce");
    return init === undefined && a.length > 0
      ? a.slice(1).reduce((acc, v, i) => f(acc, v, i + 1), a[0])
      : a.reduce((acc, v, i) => f(acc, v, i), init);
  },
  sort: (a, [fn]) => {
    const copy = [...a];
    if (fn !== undefined) {
      const f = asLambda(fn, "sort");
      return copy.sort((x, y) => toNumber(f(x, y), "sort comparator"));
    }
    return copy.sort(compareValues);
  },
  sortBy: (a, [key, dir]) => {
    const sign = typeof dir === "string" && dir.toLowerCase() === "desc" ? -1 : 1;
    return [...a].sort((x, y) => sign * compareValues(keyed(x, key, "sortBy"), keyed(y, key, "sortBy")));
  },
  groupBy: (a, [key]) => {
    const out: Record<string, unknown[]> = Object.create(null);
    for (const entry of a) {
      const group = stringify(keyed(entry, key, "groupBy"));
      if (isBlockedKey(group)) continue;
      (out[group] ??= []).push(entry);
    }
    return { ...out };
  },
  count: (a, [fn]) => (fn === undefined ? a.length : a.filter((v, i) => Boolean(asLambda(fn, "count")(v, i))).length),
  toString: (a: unknown[]) => stringify(a),
  toJsonString: (a: unknown[]) => stringify(a),
};

const objectMethods: Record<string, (o: Record<string, unknown>, args: unknown[]) => unknown> = {
  keys: (o) => Object.keys(o),
  values: (o) => Object.values(o),
  entries: (o) => Object.entries(o),
  hasKey: (o, [k]) => Object.prototype.hasOwnProperty.call(o, stringify(k)),
  isEmpty: (o) => Object.keys(o).length === 0,
  isNotEmpty: (o) => Object.keys(o).length > 0,
  pick: (o, keys) => Object.fromEntries(keys.map(stringify).filter((k) => k in o && !isBlockedKey(k)).map((k) => [k, o[k]])),
  omit: (o, keys) => {
    const drop = new Set(keys.map(stringify));
    return Object.fromEntries(Object.entries(o).filter(([k]) => !drop.has(k)));
  },
  merge: (o, [other]) => {
    if (!isRecordLike(other)) fail("merge() needs an object.");
    return { ...o, ...Object.fromEntries(Object.entries(other).filter(([k]) => !isBlockedKey(k))) };
  },
  get: (o, [path, fallback]) => {
    const found = pathGet(o, stringify(path));
    return found === undefined ? fallback : found;
  },
  toString: (o: Record<string, unknown>) => stringify(o),
  toJsonString: (o: Record<string, unknown>) => stringify(o),
};

const numberMethods: Record<string, (n: number, args: unknown[]) => unknown> = {
  toFixed: (n, [d]) => n.toFixed(Math.min(Math.max(toNumber(d ?? 0), 0), 20)),
  toString: (n: number, args: unknown[]) => n.toString(args[0] === undefined ? 10 : Math.min(Math.max(toNumber(args[0]), 2), 36)),
  round: (n, [d]) => {
    const places = Math.min(Math.max(toNumber(d ?? 0), 0), 15);
    const factor = 10 ** places;
    return Math.round((n + Number.EPSILON) * factor) / factor;
  },
  floor: (n) => Math.floor(n),
  ceil: (n) => Math.ceil(n),
  abs: (n) => Math.abs(n),
  isEven: (n) => n % 2 === 0,
  isOdd: (n) => Math.abs(n % 2) === 1,
  isInteger: (n) => Number.isInteger(n),
  format: (n, [locale]) => new Intl.NumberFormat(locale === undefined ? "en-US" : stringify(locale)).format(n),
  toNumber: (n) => n,
  toBoolean: (n) => n !== 0,
};

function toDuration(value: unknown): DateDuration {
  if (!isRecordLike(value)) return fail("Expected an object like { days: 1 }.");
  const out: Record<string, number> = {};
  for (const [key, amount] of Object.entries(value)) {
    if (!["years", "quarters", "months", "weeks", "days", "hours", "minutes", "seconds", "milliseconds"].includes(key)) {
      fail(`Unknown duration unit '${key}'.`);
    }
    out[key] = toNumber(amount, key);
  }
  return out as DateDuration;
}

const dateMethods: Record<string, (d: FlowDate, args: unknown[]) => unknown> = {
  toISO: (d) => d.toISO(),
  toDate: (d) => d.toDate(),
  toString: (d: FlowDate) => d.toISO(),
  toMillis: (d) => d.toMillis(),
  toSeconds: (d) => d.toSeconds(),
  format: (d, [pattern]) => d.format(pattern === undefined ? undefined : stringify(pattern)),
  toZone: (d, [zone]) => d.toZone(stringify(zone)),
  plus: (d, [dur]) => d.plus(toDuration(dur)),
  minus: (d, [dur]) => d.minus(toDuration(dur)),
  startOf: (d, [u]) => d.startOf(normalizeUnit(u) ?? fail("Unknown date unit.")),
  endOf: (d, [u]) => d.endOf(normalizeUnit(u) ?? fail("Unknown date unit.")),
  diff: (d, [other, u]) => d.diff(asDate(other, d.zone), u === undefined ? "millisecond" : normalizeUnit(u) ?? fail("Unknown date unit.")),
  isBefore: (d, [other]) => d.isBefore(asDate(other, d.zone)),
  isAfter: (d, [other]) => d.isAfter(asDate(other, d.zone)),
  isSame: (d, [other, u]) => d.isSame(asDate(other, d.zone), u === undefined ? "millisecond" : normalizeUnit(u) ?? fail("Unknown date unit.")),
};

const DATE_PROPS = new Set([
  "year", "month", "day", "hour", "minute", "second", "millisecond",
  "weekday", "quarter", "monthLong", "weekdayLong", "zoneName", "offsetMinutes",
]);

const regexMethods: Record<string, (r: RegExp, args: unknown[]) => unknown> = {
  test: (r, [s]) => { r.lastIndex = 0; return r.test(limitedInput(stringify(s))); },
  exec: (r, [s]) => { r.lastIndex = 0; const m = r.exec(limitedInput(stringify(s))); return m ? Array.from(m) : null; },
};

const booleanMethods: Record<string, (b: boolean) => unknown> = {
  toString: (b: boolean) => String(b),
  toNumber: (b) => (b ? 1 : 0),
};

function callMethod(target: unknown, name: string, args: unknown[]): unknown {
  if (isBlockedKey(name)) fail(`'${name}' is not allowed.`);
  if (typeof target === "string") {
    const fn = stringMethods[name];
    return fn ? fn(target, args) : fail(`Strings have no method '${name}'.`);
  }
  if (Array.isArray(target)) {
    const fn = arrayMethods[name];
    return fn ? fn(target, args) : fail(`Arrays have no method '${name}'.`);
  }
  if (typeof target === "number") {
    const fn = numberMethods[name];
    return fn ? fn(target, args) : fail(`Numbers have no method '${name}'.`);
  }
  if (typeof target === "boolean") {
    const fn = booleanMethods[name];
    return fn ? fn(target) : fail(`Booleans have no method '${name}'.`);
  }
  if (target instanceof FlowDate) {
    const fn = dateMethods[name];
    return fn ? fn(target, args) : fail(`Dates have no method '${name}'.`);
  }
  if (target instanceof RegExp) {
    const fn = regexMethods[name];
    return fn ? fn(target, args) : fail(`Regular expressions have no method '${name}'.`);
  }
  if (isRecordLike(target)) {
    if (Object.prototype.hasOwnProperty.call(target, name) && typeof target[name] === "function") {
      return fail(`'${name}' is not callable.`);
    }
    const fn = objectMethods[name];
    return fn ? fn(target, args) : fail(`'${name}' is not a function on this object.`);
  }
  return fail(`Cannot call '${name}' on ${describeType(target)}.`);
}

function getProperty(target: unknown, key: unknown): unknown {
  if (target === null || target === undefined) {
    return fail(`Cannot read '${stringify(key)}' of ${describeType(target)}.`);
  }
  const prop = typeof key === "number" ? String(key) : key;
  if (typeof prop !== "string") return fail("Property names must be text or numbers.");
  if (isBlockedKey(prop)) return fail(`'${prop}' is not allowed.`);
  if (typeof target === "string") {
    if (prop === "length") return target.length;
    return /^\d+$/.test(prop) ? target[Number(prop)] : undefined;
  }
  if (Array.isArray(target)) {
    if (prop === "length") return target.length;
    return /^\d+$/.test(prop) ? target[Number(prop)] : undefined;
  }
  if (target instanceof FlowDate) return DATE_PROPS.has(prop) ? (target as unknown as Record<string, unknown>)[prop] : undefined;
  if (target instanceof RegExp) return prop === "source" ? target.source : prop === "flags" ? target.flags : undefined;
  if (target instanceof Namespace) {
    return Object.prototype.hasOwnProperty.call(target.members, prop) ? target.members[prop] : undefined;
  }
  if (typeof target === "object") {
    return Object.prototype.hasOwnProperty.call(target, prop) ? (target as Record<string, unknown>)[prop] : undefined;
  }
  return undefined;
}

class ShortCircuit extends Error {}

const GLOBALS: Record<string, unknown> = {
  Math: new Namespace("Math", {
    PI: Math.PI,
    E: Math.E,
    abs: trustFunction((x: unknown) => Math.abs(toNumber(x))),
    ceil: trustFunction((x: unknown) => Math.ceil(toNumber(x))),
    floor: trustFunction((x: unknown) => Math.floor(toNumber(x))),
    round: trustFunction((x: unknown) => Math.round(toNumber(x))),
    trunc: trustFunction((x: unknown) => Math.trunc(toNumber(x))),
    sign: trustFunction((x: unknown) => Math.sign(toNumber(x))),
    sqrt: trustFunction((x: unknown) => Math.sqrt(toNumber(x))),
    pow: trustFunction((x: unknown, y: unknown) => Math.pow(toNumber(x), toNumber(y))),
    log: trustFunction((x: unknown) => Math.log(toNumber(x))),
    log10: trustFunction((x: unknown) => Math.log10(toNumber(x))),
    exp: trustFunction((x: unknown) => Math.exp(toNumber(x))),
    random: trustFunction(() => Math.random()),
    max: trustFunction((...xs: unknown[]) => Math.max(...(xs.length === 1 && Array.isArray(xs[0]) ? xs[0] : xs).map((x) => toNumber(x)))),
    min: trustFunction((...xs: unknown[]) => Math.min(...(xs.length === 1 && Array.isArray(xs[0]) ? xs[0] : xs).map((x) => toNumber(x)))),
  }),
  JSON: new Namespace("JSON", {
    stringify: trustFunction((v: unknown, _r?: unknown, space?: unknown) => checkString(JSON.stringify(toJsonValue(v), null, typeof space === "number" ? Math.min(space, 8) : undefined) ?? "null")),
    parse: trustFunction((v: unknown) => {
      try { return JSON.parse(stringify(v)); } catch { return fail("The text is not valid JSON."); }
    }),
  }),
  Number: new Namespace(
    "Number",
    {
      isInteger: trustFunction((x: unknown) => Number.isInteger(x)),
      isFinite: trustFunction((x: unknown) => Number.isFinite(x)),
      isNaN: trustFunction((x: unknown) => Number.isNaN(x)),
      parseFloat: trustFunction((x: unknown) => parseFloat(stringify(x))),
      parseInt: trustFunction((x: unknown, r?: unknown) => parseInt(stringify(x), r === undefined ? 10 : toNumber(r))),
      MAX_SAFE_INTEGER: Number.MAX_SAFE_INTEGER,
      MIN_SAFE_INTEGER: Number.MIN_SAFE_INTEGER,
    },
    (v) => (v === undefined || v === null || v === "" ? 0 : toNumber(v))
  ),
  String: new Namespace("String", {}, (v) => stringify(v)),
  Boolean: new Namespace("Boolean", {}, (v) => Boolean(v)),
  Array: new Namespace("Array", { isArray: trustFunction((x: unknown) => Array.isArray(x)) }),
  Object: new Namespace("Object", {
    keys: trustFunction((o: unknown) => (isRecordLike(o) ? Object.keys(o) : [])),
    values: trustFunction((o: unknown) => (isRecordLike(o) ? Object.values(o) : [])),
    entries: trustFunction((o: unknown) => (isRecordLike(o) ? Object.entries(o) : [])),
    fromEntries: trustFunction((e: unknown) => {
      if (!Array.isArray(e)) return fail("Object.fromEntries needs an array of pairs.");
      return Object.fromEntries(
        e.filter((p): p is [unknown, unknown] => Array.isArray(p) && p.length >= 2)
          .map(([k, v]) => [stringify(k), v] as const)
          .filter(([k]) => !isBlockedKey(k))
      );
    }),
  }),
  Date: new Namespace("Date", { now: trustFunction(() => Date.now()) }),
  parseInt: trustFunction((x: unknown, r?: unknown) => parseInt(stringify(x), r === undefined ? 10 : toNumber(r))),
  parseFloat: trustFunction((x: unknown) => parseFloat(stringify(x))),
  isNaN: trustFunction((x: unknown) => Number.isNaN(Number(x))),
  encodeURIComponent: trustFunction((x: unknown) => encodeURIComponent(stringify(x))),
  decodeURIComponent: trustFunction((x: unknown) => decodeURIComponent(stringify(x))),
  NaN: Number.NaN,
  Infinity: Number.POSITIVE_INFINITY,
};

function lookup(name: string, frame: Frame | null, scope: ExprScope): unknown {
  for (let f = frame; f; f = f.parent) {
    if (f.vars.has(name)) return f.vars.get(name);
  }
  if (Object.prototype.hasOwnProperty.call(scope, name)) return scope[name];
  if (Object.prototype.hasOwnProperty.call(GLOBALS, name)) return GLOBALS[name];
  return fail(`'${name}' is not defined.`);
}

function arithmetic(op: string, l: unknown, r: unknown): unknown {
  if (op === "+") {
    if (typeof l === "string" || typeof r === "string") return checkString(stringify(l) + stringify(r));
    if (typeof l === "number" && typeof r === "number") return l + r;
    if (l instanceof FlowDate || r instanceof FlowDate) return fail("Use .plus({ days: 1 }) to add to a date.");
    if (typeof l === "object" || typeof r === "object") return fail("Cannot add objects or arrays; use concat() or merge().");
    return toNumber(l) + toNumber(r);
  }
  if (op === "-" && l instanceof FlowDate && r instanceof FlowDate) return l.ms - r.ms;
  if ((typeof l === "object" && l !== null && !(l instanceof FlowDate)) || (typeof r === "object" && r !== null && !(r instanceof FlowDate))) {
    return fail(`Cannot use ${op} with an object or array.`);
  }
  const a = l === null || l === undefined ? Number.NaN : toNumber(l);
  const b = r === null || r === undefined ? Number.NaN : toNumber(r);
  switch (op) {
    case "-": return a - b;
    case "*": return a * b;
    case "/": return a / b;
    case "%": return a % b;
    case "**": return a ** b;
    default: return fail(`Unknown operator ${op}.`);
  }
}

function evalNode(node: Ast, frame: Frame | null, scope: ExprScope, rt: Runtime): unknown {
  rt.steps += 1;
  if (rt.steps > FLOW_LIMITS.maxExpressionSteps) fail("Expression is too complex.");
  rt.depth += 1;
  if (rt.depth > FLOW_LIMITS.maxExpressionDepth * 2) fail("Expression is nested too deeply.");
  try {
    return evalInner(node, frame, scope, rt);
  } finally {
    rt.depth -= 1;
  }
}

function evalInner(node: Ast, frame: Frame | null, scope: ExprScope, rt: Runtime): unknown {
  const ev = (n: Ast) => evalNode(n, frame, scope, rt);
  switch (node.t) {
    case "lit": return node.v;
    case "id": return lookup(node.name, frame, scope);
    case "regex": return safeRegExp(node.source, node.flags);
    case "array": {
      const out = node.items.map(ev);
      if (out.length > MAX_ARRAY) fail("Array is too large.");
      return out;
    }
    case "object": {
      const out: Record<string, unknown> = {};
      for (const { key, value } of node.props) {
        const k = stringify(ev(key));
        if (isBlockedKey(k)) fail(`'${k}' is not allowed as a key.`);
        out[k] = ev(value);
      }
      return out;
    }
    case "tpl": {
      let out = node.quasis[0];
      node.exprs.forEach((expr, i) => { out += stringify(ev(expr)) + node.quasis[i + 1]; });
      return checkString(out);
    }
    case "chain": {
      try {
        return ev(node.expr);
      } catch (error) {
        if (error instanceof ShortCircuit) return undefined;
        throw error;
      }
    }
    case "member": {
      const obj = ev(node.obj);
      if (node.optional && (obj === null || obj === undefined)) throw new ShortCircuit();
      return getProperty(obj, node.name ?? ev(node.prop));
    }
    case "call": {
      const callee = node.callee;
      if (callee.t === "member") {
        const obj = ev(callee.obj);
        if (callee.optional && (obj === null || obj === undefined)) throw new ShortCircuit();
        const name = callee.name ?? stringify(ev(callee.prop));
        const args = node.args.map(ev);
        if (obj instanceof Namespace) {
          const fn = Object.prototype.hasOwnProperty.call(obj.members, name) ? obj.members[name] : undefined;
          if (typeof fn !== "function" || !trusted.has(fn)) fail(`${obj.name}.${name} is not available.`);
          return (fn as Lambda)(...args);
        }
        // A callable stored on a data object is never invoked: data is untrusted.
        return callMethod(obj, name, args);
      }
      const fn = ev(callee);
      if (node.optional && (fn === null || fn === undefined)) throw new ShortCircuit();
      const args = node.args.map(ev);
      if (fn instanceof Namespace && fn.call) return fn.call(...args);
      if (typeof fn !== "function" || !trusted.has(fn)) {
        return fail(callee.t === "id" ? `'${callee.name}' is not a function.` : "That value is not a function.");
      }
      return (fn as Lambda)(...args);
    }
    case "unary": {
      if (node.op === "typeof") {
        let operand: unknown;
        try { operand = ev(node.arg); } catch { return "undefined"; }
        return operand === null || operand instanceof FlowDate || operand instanceof RegExp
          ? "object"
          : typeof operand;
      }
      const value = ev(node.arg);
      if (node.op === "!") return !value;
      const n = value === null || value === undefined ? Number.NaN : toNumber(value);
      return node.op === "-" ? -n : n;
    }
    case "logic": {
      const left = ev(node.l);
      if (node.op === "&&") return left ? ev(node.r) : left;
      if (node.op === "||") return left ? left : ev(node.r);
      return left === null || left === undefined ? ev(node.r) : left;
    }
    case "cond": return ev(node.test) ? ev(node.a) : ev(node.b);
    case "bin": {
      const l = ev(node.l);
      const r = ev(node.r);
      switch (node.op) {
        case "===": case "==": return looseEqual(l, r);
        case "!==": case "!=": return !looseEqual(l, r);
        case "<": return compareValues(l, r) < 0;
        case ">": return compareValues(l, r) > 0;
        case "<=": return compareValues(l, r) <= 0;
        case ">=": return compareValues(l, r) >= 0;
        default: return arithmetic(node.op, l, r);
      }
    }
    case "arrow": {
      const fn: Lambda = (...args) => {
        const vars = new Map<string, unknown>();
        node.params.forEach((param, index) => vars.set(param, args[index]));
        return evalNode(node.body, { vars, parent: frame }, scope, rt);
      };
      return trustFunction(fn);
    }
  }
}

export function evaluateAst(ast: Ast, scope: ExprScope): unknown {
  const rt: Runtime = { steps: 0, depth: 0 };
  try {
    return evalNode(ast, null, scope, rt);
  } catch (error) {
    if (error instanceof ShortCircuit) return undefined;
    throw error;
  }
}

/** Converts evaluator-only values (dates, regexes) into plain JSON data. */
export function toPlainValue(value: unknown): unknown {
  if (value instanceof FlowDate) return value.toISO();
  if (value instanceof RegExp) return `/${value.source}/${value.flags}`;
  if (typeof value === "function" || value instanceof Namespace) {
    return fail("An expression returned a function instead of a value.");
  }
  if (Array.isArray(value)) return value.map(toPlainValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !isBlockedKey(key))
        .map(([key, entry]) => [key, toPlainValue(entry)])
    );
  }
  return value;
}

/** Helper functions available to every expression. */
export function createExpressionHelpers(zone: string): ExprScope {
  return {
    $now: FlowDate.now(zone),
    $today: FlowDate.now(zone).startOf("day"),
    $timezone: zone,
    $date: trustFunction((input: unknown, z?: unknown) => asDate(input, z === undefined ? zone : stringify(z))),
    $if: trustFunction((cond: unknown, a: unknown, b: unknown) => (cond ? a : b)),
    $ifEmpty: trustFunction((value: unknown, fallback: unknown) => {
      const empty =
        value === null || value === undefined || value === "" ||
        (Array.isArray(value) && value.length === 0) ||
        (isRecordLike(value) && Object.keys(value).length === 0);
      return empty ? fallback : value;
    }),
    $isEmpty: trustFunction((value: unknown) =>
      value === null || value === undefined || value === "" ||
      (Array.isArray(value) && value.length === 0) ||
      (isRecordLike(value) && Object.keys(value).length === 0)
    ),
    $min: trustFunction((...xs: unknown[]) => Math.min(...(xs.length === 1 && Array.isArray(xs[0]) ? xs[0] : xs).map((x) => toNumber(x)))),
    $max: trustFunction((...xs: unknown[]) => Math.max(...(xs.length === 1 && Array.isArray(xs[0]) ? xs[0] : xs).map((x) => toNumber(x)))),
    $uuid: trustFunction(() => crypto.randomUUID()),
  };
}

export { Namespace };
