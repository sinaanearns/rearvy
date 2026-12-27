import { createHash, createHmac, randomBytes, randomInt, randomUUID } from "node:crypto";

import { DATE_UNITS, FlowDate, normalizeUnit, type DateDuration } from "../datetime";
import { Namespace, safeRegExp } from "../expr";
import { FLOW_LIMITS } from "../limits";
import type { NodeContext, NodeTypeDef } from "../node-types";
import { p } from "../params";
import { FlowError, type FlowItem } from "../types";
import {
  cloneJson,
  derive,
  getPath,
  mapItems,
  maskSecretValues,
  secretNamesIn,
  setPath,
  toDateStrict,
  toNumberStrict,
  toOutputs,
  toText,
} from "./helpers";

/** Loads any stored secrets named in the node's parameters, for this node only. */
async function secretScope(ctx: NodeContext): Promise<{ scope: Record<string, unknown>; values: string[] }> {
  const names = Array.from(secretNamesIn(ctx.node.parameters));
  if (names.length === 0) return { scope: {}, values: [] };
  const resolved = await ctx.services.secrets.resolve(names);
  const missing = names.filter((n) => resolved[n] === undefined);
  if (missing.length > 0) {
    throw new FlowError("validation", `Secret${missing.length > 1 ? "s" : ""} not found: ${missing.join(", ")}. Add ${missing.length > 1 ? "them" : "it"} first.`);
  }
  return { scope: { $secrets: new Namespace("$secrets", resolved) }, values: Object.values(resolved) };
}

function targetOf(params: Record<string, unknown>, fallback: string): string {
  return String(params.target || params.field || fallback);
}

// ---------------------------------------------------------------- JSON

export const jsonNode: NodeTypeDef = {
  type: "data.json",
  label: "JSON parse / stringify",
  category: "data",
  description: "Parses JSON text in a field into data, or turns a field's data into JSON text.",
  params: [
    p.oneOf("operation", ["parse", "stringify"], "Direction.", { required: true }),
    p.str("field", "Field to read, e.g. \"body\".", { required: true }),
    p.str("target", "Field to write. Defaults to the same field."),
    p.bool("pretty", "For stringify: indent the output.", { default: false }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    const mapped = await mapItems(ctx, (item, index) => {
      const params = ctx.params(index);
      const json = cloneJson(item.json);
      const value = getPath(json, String(params.field));
      let result: unknown;
      if (params.operation === "parse") {
        if (typeof value !== "string") throw new FlowError("node", `Field '${params.field}' is not text, so it cannot be parsed as JSON.`);
        try { result = JSON.parse(value); } catch { throw new FlowError("node", `Field '${params.field}' does not contain valid JSON.`); }
      } else {
        result = JSON.stringify(value ?? null, null, params.pretty === true ? 2 : undefined);
      }
      setPath(json, targetOf(params, "value"), result);
      return derive(item, json);
    });
    return { outputs: toOutputs(mapped, ctx) };
  },
};

// ---------------------------------------------------------------- Text

const TEXT_OPERATIONS = [
  "lowercase", "uppercase", "titlecase", "trim", "replace", "regex_replace", "regex_extract", "split",
  "join", "truncate", "slugify", "strip_html", "extract_emails", "extract_urls", "word_count", "length",
] as const;

export function runTextOperation(operation: string, value: unknown, params: Record<string, unknown>): unknown {
  const text = toText(value);
  switch (operation) {
    case "lowercase": return text.toLowerCase();
    case "uppercase": return text.toUpperCase();
    case "titlecase": return text.replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
    case "trim": return text.trim();
    case "replace": {
      const search = toText(params.search);
      if (!search) throw new FlowError("node", "replace needs 'search'.");
      return params.all === false ? text.replace(search, toText(params.replacement)) : text.split(search).join(toText(params.replacement));
    }
    case "regex_replace": {
      if (text.length > 200_000) throw new FlowError("node", "Text is too large for a pattern.");
      const flags = toText(params.flags || "g");
      return text.replace(safeRegExp(toText(params.pattern), flags), toText(params.replacement));
    }
    case "regex_extract": {
      if (text.length > 200_000) throw new FlowError("node", "Text is too large for a pattern.");
      const flags = toText(params.flags);
      const group = Math.max(0, Math.trunc(Number(params.group ?? 0)));
      if (params.all === true) {
        const re = safeRegExp(toText(params.pattern), flags.includes("g") ? flags : `${flags}g`);
        return Array.from(text.matchAll(re), (m) => m[group] ?? null).slice(0, 1000);
      }
      const match = safeRegExp(toText(params.pattern), flags.replace("g", "")).exec(text);
      return match ? match[group] ?? null : null;
    }
    case "split": return text.split(toText(params.separator ?? ",")).slice(0, 10_000);
    case "join": {
      if (!Array.isArray(value)) throw new FlowError("node", "join needs a list field.");
      return value.map(toText).join(toText(params.separator ?? ", "));
    }
    case "truncate": {
      const length = Math.max(1, Math.trunc(Number(params.length ?? 100)));
      const suffix = toText(params.suffix ?? "…");
      return text.length <= length ? text : `${text.slice(0, Math.max(0, length - suffix.length))}${suffix}`;
    }
    case "slugify":
      return text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    case "strip_html": return stripHtml(text);
    case "extract_emails": return Array.from(new Set(text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []));
    case "extract_urls": return Array.from(new Set(text.match(/https?:\/\/[^\s<>"')]+/g) ?? []));
    case "word_count": return text.trim() === "" ? 0 : text.trim().split(/\s+/).length;
    case "length": return Array.isArray(value) ? value.length : text.length;
    default: throw new FlowError("node", `Unknown text operation '${operation}'.`);
  }
}

export const textNode: NodeTypeDef = {
  type: "data.text",
  label: "Text operations",
  category: "data",
  description:
    "Transforms a text field: lowercase, uppercase, titlecase, trim, replace, regex_replace, regex_extract, split, join, truncate, slugify, strip_html, extract_emails, extract_urls, word_count, length. The result is written to target (default: the same field).",
  params: [
    p.oneOf("operation", TEXT_OPERATIONS, "What to do.", { required: true }),
    p.str("field", "Field to read, e.g. \"message\".", { required: true }),
    p.str("target", "Field to write. Defaults to the same field."),
    p.str("search", "replace: text to find."),
    p.str("replacement", "replace / regex_replace: replacement text."),
    p.bool("all", "replace: replace every occurrence (default true). regex_extract: return every match as a list.", { default: undefined }),
    p.str("pattern", "regex_replace / regex_extract: the regular expression, without slashes."),
    p.str("flags", "Regex flags, e.g. \"i\" for case-insensitive."),
    p.num("group", "regex_extract: which capture group to return (0 is the whole match).", { min: 0, max: 20 }),
    p.str("separator", "split / join: the separator."),
    p.num("length", "truncate: maximum length.", { min: 1, max: 100_000 }),
    p.str("suffix", "truncate: text added when cut, default …"),
  ],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    const mapped = await mapItems(ctx, (item, index) => {
      const params = ctx.params(index);
      const json = cloneJson(item.json);
      const value = getPath(json, String(params.field));
      setPath(json, targetOf(params, "text"), runTextOperation(String(params.operation), value, params));
      return derive(item, json);
    });
    return { outputs: toOutputs(mapped, ctx) };
  },
  examples: [{ title: "Lowercase an email", parameters: { operation: "lowercase", field: "email" } }],
};

// ---------------------------------------------------------------- Math

const MATH_OPERATIONS = [
  "add", "subtract", "multiply", "divide", "modulo", "power", "round", "floor", "ceil", "abs",
  "min", "max", "clamp", "percent", "percent_change",
] as const;

export function runMathOperation(operation: string, value: unknown, params: Record<string, unknown>): number {
  const a = toNumberStrict(value, "The field");
  const needOperand = (): number => toNumberStrict(params.operand, "'operand'");
  switch (operation) {
    case "add": return a + needOperand();
    case "subtract": return a - needOperand();
    case "multiply": return a * needOperand();
    case "divide": {
      const b = needOperand();
      if (b === 0) throw new FlowError("node", "Cannot divide by zero.");
      return a / b;
    }
    case "modulo": {
      const b = needOperand();
      if (b === 0) throw new FlowError("node", "Cannot take a remainder by zero.");
      return a % b;
    }
    case "power": return a ** needOperand();
    case "round": {
      const factor = 10 ** Math.min(Math.max(Math.trunc(Number(params.decimals ?? 0)), 0), 12);
      return Math.round((a + Number.EPSILON) * factor) / factor;
    }
    case "floor": return Math.floor(a);
    case "ceil": return Math.ceil(a);
    case "abs": return Math.abs(a);
    case "min": return Math.min(a, needOperand());
    case "max": return Math.max(a, needOperand());
    case "clamp": return Math.min(Math.max(a, needOperand()), toNumberStrict(params.operand2, "'operand2'"));
    case "percent": {
      const b = needOperand();
      if (b === 0) throw new FlowError("node", "Cannot take a percentage of zero.");
      return (a / b) * 100;
    }
    case "percent_change": {
      const b = needOperand();
      if (b === 0) throw new FlowError("node", "Cannot calculate change from zero.");
      return ((a - b) / Math.abs(b)) * 100;
    }
    default: throw new FlowError("node", `Unknown math operation '${operation}'.`);
  }
}

export const mathNode: NodeTypeDef = {
  type: "data.math",
  label: "Math",
  category: "data",
  description:
    "Does arithmetic on a number field: add, subtract, multiply, divide, modulo, power, round, floor, ceil, abs, min, max, clamp (operand = low, operand2 = high), percent (field / operand * 100), percent_change (from operand to field). Writes to target (default: the same field). For anything fancier, compute it with a {{ expression }} in an Edit fields node.",
  params: [
    p.oneOf("operation", MATH_OPERATIONS, "The operation.", { required: true }),
    p.str("field", "Field holding the number.", { required: true }),
    p.num("operand", "The second number, for operations that need one."),
    p.num("operand2", "clamp: the upper bound."),
    p.num("decimals", "round: decimal places.", { min: 0, max: 12, default: 0 }),
    p.str("target", "Field to write. Defaults to the same field."),
  ],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    const mapped = await mapItems(ctx, (item, index) => {
      const params = ctx.params(index);
      const json = cloneJson(item.json);
      const result = runMathOperation(String(params.operation), getPath(json, String(params.field)), params);
      setPath(json, targetOf(params, "result"), result);
      return derive(item, json);
    });
    return { outputs: toOutputs(mapped, ctx) };
  },
};

// ---------------------------------------------------------------- Date / time

const DATE_OPERATIONS = ["now", "parse", "format", "add", "subtract", "diff", "start_of", "end_of", "to_timezone", "extract"] as const;
const DATE_PARTS = ["year", "month", "day", "hour", "minute", "second", "weekday", "weekdayName", "quarter", "week", "dayOfYear", "unix"] as const;

function weekOfYear(date: FlowDate): number {
  const startOfYear = date.startOf("year");
  const days = Math.floor((date.startOf("day").ms - startOfYear.ms) / 86_400_000);
  return Math.floor((days + startOfYear.weekday - 1) / 7) + 1;
}

export function runDateOperation(operation: string, params: Record<string, unknown>, zone: string): unknown {
  const tz = params.timezone ? String(params.timezone) : zone;
  const base = params.value === undefined || params.value === null || params.value === ""
    ? FlowDate.now(tz)
    : toDateStrict(params.value, tz, "'value'");
  const unit = normalizeUnit(params.unit);
  const amount = params.amount === undefined ? 0 : toNumberStrict(params.amount, "'amount'");
  const duration = (sign: 1 | -1): DateDuration => {
    if (!unit) throw new FlowError("node", `'unit' must be one of ${DATE_UNITS.join(", ")}.`);
    return { [`${unit}s`]: sign * amount } as DateDuration;
  };
  switch (operation) {
    case "now": return FlowDate.now(tz).toISO();
    case "parse": return base.toISO();
    case "format": return base.format(String(params.format || "yyyy-MM-dd HH:mm:ss"));
    case "add": return base.plus(duration(1)).toISO();
    case "subtract": return base.plus(duration(-1)).toISO();
    case "diff": {
      const other = toDateStrict(params.other, tz, "'other'");
      return base.diff(other, unit ?? "day");
    }
    case "start_of": return base.startOf(unit ?? "day").toISO();
    case "end_of": return base.endOf(unit ?? "day").toISO();
    case "to_timezone": return base.toZone(String(params.timezone || "UTC")).toISO();
    case "extract": {
      switch (String(params.part ?? "year")) {
        case "year": return base.year;
        case "month": return base.month;
        case "day": return base.day;
        case "hour": return base.hour;
        case "minute": return base.minute;
        case "second": return base.second;
        case "weekday": return base.weekday;
        case "weekdayName": return base.weekdayLong;
        case "quarter": return base.quarter;
        case "week": return weekOfYear(base);
        case "dayOfYear": return Math.floor((base.startOf("day").ms - base.startOf("year").ms) / 86_400_000) + 1;
        case "unix": return base.toSeconds();
        default: throw new FlowError("node", `'part' must be one of ${DATE_PARTS.join(", ")}.`);
      }
    }
    default: throw new FlowError("node", `Unknown date operation '${operation}'.`);
  }
}

export const dateTimeNode: NodeTypeDef = {
  type: "data.datetime",
  label: "Date and time",
  category: "data",
  description:
    "Date maths in the automation's timezone. Operations: now, parse, format (pattern like \"yyyy-MM-dd HH:mm\"), add / subtract (amount + unit), diff (value minus other, in unit), start_of / end_of (unit), to_timezone, extract (part: year, month, day, hour, minute, second, weekday, weekdayName, quarter, week, dayOfYear, unix). 'value' defaults to now. The result goes to 'target' (default \"date\").",
  params: [
    p.oneOf("operation", DATE_OPERATIONS, "What to do.", { required: true }),
    p.str("value", "The date to work on, e.g. {{ $json.createdAt }}. Empty means now."),
    p.str("target", "Field to write the result to.", { default: "date" }),
    p.num("amount", "add / subtract: how many units."),
    p.oneOf("unit", DATE_UNITS, "add / subtract / diff / start_of / end_of: the unit."),
    p.str("format", "format: pattern. Tokens: yyyy MM dd HH mm ss SSS EEEE MMMM a ZZ."),
    p.str("timezone", "IANA timezone such as \"America/New_York\". Defaults to the automation's."),
    p.str("other", "diff: the date to subtract."),
    p.oneOf("part", DATE_PARTS, "extract: which part."),
  ],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    const mapped = await mapItems(ctx, (item, index) => {
      const params = ctx.params(index);
      const json = cloneJson(item.json);
      setPath(json, String(params.target || "date"), runDateOperation(String(params.operation), params, ctx.run.timezone));
      return derive(item, json);
    });
    return { outputs: toOutputs(mapped, ctx) };
  },
  examples: [{ title: "Three days from now", parameters: { operation: "add", amount: 3, unit: "day", target: "dueDate" } }],
};

// ---------------------------------------------------------------- Crypto

const CRYPTO_OPERATIONS = [
  "hash", "hmac", "uuid", "random_string", "random_number", "base64_encode", "base64_decode", "url_encode", "url_decode",
] as const;

export function runCryptoOperation(operation: string, params: Record<string, unknown>): unknown {
  const value = toText(params.value);
  const algorithm = String(params.algorithm || "sha256");
  if (!["md5", "sha1", "sha256", "sha512"].includes(algorithm)) throw new FlowError("node", "algorithm must be md5, sha1, sha256 or sha512.");
  const encoding = params.encoding === "base64" ? "base64" : "hex";
  switch (operation) {
    case "hash": return createHash(algorithm).update(value).digest(encoding);
    case "hmac": {
      const key = toText(params.key);
      if (!key) throw new FlowError("node", "hmac needs a key (use {{ $secrets.NAME }} for stored secrets).");
      return createHmac(algorithm, key).update(value).digest(encoding);
    }
    case "uuid": return randomUUID();
    case "random_string": {
      const length = Math.min(Math.max(Math.trunc(Number(params.length ?? 16)), 1), 256);
      return randomBytes(length).toString("base64url").slice(0, length);
    }
    case "random_number": {
      const min = Math.trunc(Number(params.min ?? 0));
      const max = Math.trunc(Number(params.max ?? 100));
      if (!(max > min)) throw new FlowError("node", "max must be greater than min.");
      return randomInt(min, max + 1);
    }
    case "base64_encode": return Buffer.from(value, "utf8").toString("base64");
    case "base64_decode": return Buffer.from(value, "base64").toString("utf8");
    case "url_encode": return encodeURIComponent(value);
    case "url_decode": return decodeURIComponent(value);
    default: throw new FlowError("node", `Unknown crypto operation '${operation}'.`);
  }
}

export const cryptoNode: NodeTypeDef = {
  type: "data.crypto",
  label: "Crypto and encoding",
  category: "data",
  description:
    "Hashes (md5, sha1, sha256, sha512), HMAC signatures, UUIDs, random strings/numbers and base64/URL encoding. For HMAC keys, store the key as an automation secret and write {{ $secrets.NAME }}. The result goes to 'target' (default \"result\").",
  params: [
    p.oneOf("operation", CRYPTO_OPERATIONS, "What to do.", { required: true }),
    p.str("value", "The text to process, e.g. {{ $json.body }}."),
    p.oneOf("algorithm", ["md5", "sha1", "sha256", "sha512"], "Hash algorithm.", { default: "sha256" }),
    p.str("key", "hmac: the key. Use {{ $secrets.NAME }}.", { secret: true }),
    p.oneOf("encoding", ["hex", "base64"], "Output encoding for hash / hmac.", { default: "hex" }),
    p.num("length", "random_string: length.", { min: 1, max: 256 }),
    p.num("min", "random_number: lowest value."),
    p.num("max", "random_number: highest value."),
    p.str("target", "Field to write.", { default: "result" }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    const { scope, values } = await secretScope(ctx);
    const mapped = await mapItems(ctx, (item, index) => {
      const params = ctx.params(index, scope);
      const json = cloneJson(item.json);
      setPath(json, String(params.target || "result"), runCryptoOperation(String(params.operation), params));
      return derive(item, maskSecretValues(json, params.operation === "hmac" ? [] : values));
    });
    return { outputs: toOutputs(mapped, ctx) };
  },
};

// ---------------------------------------------------------------- CSV

export function parseCsv(text: string, delimiter = ",", maxRows = FLOW_LIMITS.maxItemsPerNode + 1): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === "") {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
      if (rows.length > maxRows) throw new FlowError("limit", `The CSV has more than ${maxRows - 1} rows, which is the limit.`);
    } else field += ch;
  }
  row.push(field);
  if (row.length > 1 || row[0] !== "") rows.push(row);
  if (rows.length > maxRows) throw new FlowError("limit", `The CSV has more than ${maxRows - 1} rows, which is the limit.`);
  return rows;
}

function csvCell(value: unknown, delimiter: string): string {
  const text = typeof value === "object" && value !== null ? JSON.stringify(value) : toText(value);
  // A leading formula character is neutralized so a spreadsheet will not run it.
  const safe = /^[=+\-@]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text) ? `'${text}` : text;
  return /["\r\n]/.test(safe) || safe.includes(delimiter) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export const csvNode: NodeTypeDef = {
  type: "data.csv",
  label: "CSV",
  category: "data",
  description:
    "parse: turns CSV text in a field into one item per row (first row is the header unless header is false). generate: turns all items into one item with a 'csv' text field. Cells starting with = + - @ are neutralized so spreadsheets will not run them.",
  params: [
    p.oneOf("operation", ["parse", "generate"], "Direction.", { required: true }),
    p.str("field", "parse: the field holding the CSV text.", { default: "data" }),
    p.str("delimiter", "Column separator.", { default: "," }),
    p.bool("header", "parse: the first row holds column names.", { default: true }),
    p.list("columns", "generate: columns to write, in order. Empty uses every field.", p.str("column", "A column"), { default: [] }),
    p.str("target", "generate: field to write the CSV text to.", { default: "csv" }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    const params = ctx.params(0);
    const delimiter = String(params.delimiter || ",").slice(0, 1) || ",";
    if (params.operation === "generate") {
      const columns = (params.columns as string[] | undefined)?.length
        ? (params.columns as string[])
        : Array.from(new Set(ctx.items.flatMap((item) => Object.keys(item.json))));
      const lines = [columns.map((c) => csvCell(c, delimiter)).join(delimiter)];
      for (const item of ctx.items) lines.push(columns.map((c) => csvCell(getPath(item.json, c), delimiter)).join(delimiter));
      return { outputs: { main: [{ json: { [String(params.target || "csv")]: lines.join("\n"), rows: ctx.items.length } }] } };
    }
    const out: FlowItem[] = [];
    for (const [index, item] of ctx.items.entries()) {
      const text = toText(getPath(item.json, String(ctx.params(index).field || "data")));
      const rows = parseCsv(text, delimiter);
      const header = params.header === false ? rows[0]?.map((_, i) => `column_${i + 1}`) ?? [] : (rows.shift() ?? []);
      if (header.length > 100) throw new FlowError("limit", "The CSV has more than 100 columns.");
      for (const row of rows) out.push(derive(item, Object.fromEntries(header.map((h, i) => [h.trim() || `column_${i + 1}`, row[i] ?? ""]))));
    }
    return { outputs: { main: out } };
  },
};

// ---------------------------------------------------------------- HTML

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Math.min(parseInt(d, 10), 0x10ffff)))
    .replace(/&([a-z]+);/gi, (m, name: string) => ENTITIES[name.toLowerCase()] ?? m);
}

export function stripHtml(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript|template)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6])\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function htmlAttr(tag: string, name: string): string | null {
  const m = new RegExp(`${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return m ? decodeEntities(m[2] ?? m[3] ?? m[4] ?? "") : null;
}

export function htmlToMarkdown(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript|template)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n: string, t: string) => `\n${"#".repeat(Number(n))} ${stripHtml(t)}\n`)
      .replace(/<a\s[^>]*href\s*=\s*("([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi, (_, _q, a: string, b: string, t: string) => `[${stripHtml(t)}](${a ?? b})`)
      .replace(/<(strong|b)>([\s\S]*?)<\/\1>/gi, "**$2**")
      .replace(/<(em|i)>([\s\S]*?)<\/\1>/gi, "*$2*")
      .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, t: string) => `\n- ${stripHtml(t)}`)
      .replace(/<(br|\/p|\/div)\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, "")
  )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function runHtmlOperation(operation: string, html: string, baseUrl: string | null): unknown {
  switch (operation) {
    case "to_text": return stripHtml(html);
    case "to_markdown": return htmlToMarkdown(html);
    case "extract_title": {
      const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
      return m ? stripHtml(m[1]) : null;
    }
    case "extract_links": {
      const links: Array<{ text: string; href: string }> = [];
      for (const m of html.matchAll(/<a\s[^>]*>([\s\S]*?)<\/a>/gi)) {
        const href = htmlAttr(m[0], "href");
        if (!href || href.startsWith("#") || /^(javascript|data):/i.test(href)) continue;
        let absolute = href;
        if (baseUrl) { try { absolute = new URL(href, baseUrl).toString(); } catch { /* keep as written */ } }
        links.push({ text: stripHtml(m[1]).slice(0, 200), href: absolute });
        if (links.length >= 500) break;
      }
      return links;
    }
    case "extract_headings":
      return Array.from(html.matchAll(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi), (m) => ({ level: Number(m[1]), text: stripHtml(m[2]).slice(0, 300) })).slice(0, 200);
    case "extract_meta": {
      const meta: Record<string, string> = {};
      for (const m of html.matchAll(/<meta\s[^>]*>/gi)) {
        const name = htmlAttr(m[0], "name") ?? htmlAttr(m[0], "property");
        const content = htmlAttr(m[0], "content");
        if (name && content && !(name in meta) && name !== "__proto__") meta[name] = content.slice(0, 500);
      }
      return meta;
    }
    default: throw new FlowError("node", `Unknown HTML operation '${operation}'.`);
  }
}

export const htmlNode: NodeTypeDef = {
  type: "data.html",
  label: "HTML",
  category: "data",
  description:
    "Reads HTML text (a fetched page, an email body). Operations: to_text, to_markdown, extract_title, extract_links ({ text, href }), extract_headings, extract_meta. Scripts and styles are always dropped. Use baseUrl to make links absolute.",
  params: [
    p.oneOf("operation", ["to_text", "to_markdown", "extract_title", "extract_links", "extract_headings", "extract_meta"], "What to do.", { required: true }),
    p.str("field", "Field holding the HTML.", { required: true }),
    p.str("baseUrl", "extract_links: resolve relative links against this URL."),
    p.str("target", "Field to write. Defaults to the same field."),
  ],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    const mapped = await mapItems(ctx, (item, index) => {
      const params = ctx.params(index);
      const json = cloneJson(item.json);
      const html = toText(getPath(json, String(params.field)));
      if (html.length > 1_000_000) throw new FlowError("node", "The HTML is larger than 1 MB.");
      setPath(json, targetOf(params, "html"), runHtmlOperation(String(params.operation), html, params.baseUrl ? String(params.baseUrl) : null));
      return derive(item, json);
    });
    return { outputs: toOutputs(mapped, ctx) };
  },
};

export const DATA_CONVERT_NODES: NodeTypeDef[] = [
  jsonNode,
  textNode,
  mathNode,
  dateTimeNode,
  cryptoNode,
  csvNode,
  htmlNode,
];
