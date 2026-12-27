import { containsExpression } from "./expr";
import { isBlockedKey, isPlainObject } from "./json";

/**
 * A node's parameters are described once, here, and that single description
 * drives three things: validation when a flow is saved, coercion when it runs,
 * and the documentation Rearvy reads from the catalog. Anything that is text
 * containing `{{ }}` is accepted at save time in place of a literal, because
 * its real value only exists while a run is in flight.
 */

export type ParamType = "string" | "number" | "boolean" | "enum" | "json" | "object" | "array";

export type ParamSpec = {
  name: string;
  type: ParamType;
  description: string;
  required?: boolean;
  default?: unknown;
  options?: readonly string[];
  min?: number;
  max?: number;
  fields?: ParamSpec[];
  items?: ParamSpec;
  /** An object with `fields` normally rejects other keys; open allows them. */
  open?: boolean;
  secret?: boolean;
  example?: unknown;
};

type Opts = Partial<Omit<ParamSpec, "name" | "type" | "description" | "fields" | "items" | "options">>;

export const p = {
  str: (name: string, description: string, opts: Opts = {}): ParamSpec => ({ name, type: "string", description, ...opts }),
  num: (name: string, description: string, opts: Opts = {}): ParamSpec => ({ name, type: "number", description, ...opts }),
  bool: (name: string, description: string, opts: Opts = {}): ParamSpec => ({ name, type: "boolean", description, ...opts }),
  oneOf: (name: string, options: readonly string[], description: string, opts: Opts = {}): ParamSpec => ({
    name, type: "enum", description, options, ...opts,
  }),
  json: (name: string, description: string, opts: Opts = {}): ParamSpec => ({ name, type: "json", description, ...opts }),
  obj: (name: string, description: string, fields?: ParamSpec[], opts: Opts = {}): ParamSpec => ({
    name, type: "object", description, fields, ...opts,
  }),
  list: (name: string, description: string, items: ParamSpec, opts: Opts = {}): ParamSpec => ({
    name, type: "array", description, items, ...opts,
  }),
};

export type ValidationMode = { runtime: boolean };

function isExpression(value: unknown): value is string {
  return typeof value === "string" && containsExpression(value);
}

function label(path: string) {
  return `'${path}'`;
}

function coerceBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const t = value.trim().toLowerCase();
    if (["true", "1", "yes", "y", "on"].includes(t)) return true;
    if (["false", "0", "no", "n", "off", ""].includes(t)) return false;
  }
  return null;
}

function validateValue(spec: ParamSpec, value: unknown, path: string, mode: ValidationMode, issues: string[]): unknown {
  if (value === undefined || value === null) {
    if (spec.default !== undefined) return spec.default;
    if (spec.required) issues.push(`${label(path)} is required.`);
    return undefined;
  }

  // At save time an expression stands in for any literal; its value is checked when it runs.
  if (!mode.runtime && isExpression(value)) return value;

  switch (spec.type) {
    case "string": {
      let text: string;
      if (typeof value === "string") text = value;
      else if (typeof value === "number" || typeof value === "boolean") text = String(value);
      else {
        issues.push(`${label(path)} must be text.`);
        return undefined;
      }
      if (spec.required && text.trim() === "" && spec.default === undefined) {
        issues.push(`${label(path)} cannot be empty.`);
      }
      if (spec.max !== undefined && text.length > spec.max) {
        issues.push(`${label(path)} must be at most ${spec.max} characters.`);
      }
      return text;
    }
    case "number": {
      const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
      if (!Number.isFinite(n)) {
        issues.push(`${label(path)} must be a number.`);
        return undefined;
      }
      if (spec.min !== undefined && n < spec.min) issues.push(`${label(path)} must be at least ${spec.min}.`);
      if (spec.max !== undefined && n > spec.max) issues.push(`${label(path)} must be at most ${spec.max}.`);
      return n;
    }
    case "boolean": {
      const b = coerceBoolean(value);
      if (b === null) {
        issues.push(`${label(path)} must be true or false.`);
        return undefined;
      }
      return b;
    }
    case "enum": {
      const options = spec.options ?? [];
      const text = typeof value === "string" ? value.trim() : String(value);
      const match = options.find((o) => o === text) ?? options.find((o) => o.toLowerCase() === text.toLowerCase());
      if (!match) {
        issues.push(`${label(path)} must be one of ${options.join(", ")} (got "${text.slice(0, 40)}").`);
        return undefined;
      }
      return match;
    }
    case "json":
      return value;
    case "object": {
      let candidate = value;
      if (mode.runtime && typeof candidate === "string") {
        try { candidate = JSON.parse(candidate); } catch { /* reported below */ }
      }
      if (!isPlainObject(candidate)) {
        issues.push(`${label(path)} must be an object.`);
        return undefined;
      }
      if (!spec.fields) {
        return Object.fromEntries(Object.entries(candidate).filter(([k]) => !isBlockedKey(k)));
      }
      return validateObject(spec.fields, candidate, path, mode, issues, spec.open === true);
    }
    case "array": {
      let candidate = value;
      if (mode.runtime && typeof candidate === "string") {
        try { candidate = JSON.parse(candidate); } catch { /* reported below */ }
      }
      if (!Array.isArray(candidate)) {
        issues.push(`${label(path)} must be a list.`);
        return undefined;
      }
      if (spec.min !== undefined && candidate.length < spec.min) {
        issues.push(`${label(path)} needs at least ${spec.min} entr${spec.min === 1 ? "y" : "ies"}.`);
      }
      if (spec.max !== undefined && candidate.length > spec.max) {
        issues.push(`${label(path)} can have at most ${spec.max} entries.`);
      }
      const itemSpec = spec.items;
      return candidate.map((entry, index) =>
        itemSpec ? validateValue({ ...itemSpec, name: `${spec.name}[${index}]`, required: true }, entry, `${path}[${index}]`, mode, issues) : entry
      );
    }
  }
}

function validateObject(
  specs: ParamSpec[],
  raw: Record<string, unknown>,
  path: string,
  mode: ValidationMode,
  issues: string[],
  open: boolean
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const known = new Set(specs.map((s) => s.name));
  for (const key of Object.keys(raw)) {
    if (isBlockedKey(key)) continue;
    if (!known.has(key)) {
      if (open) out[key] = raw[key];
      else issues.push(`${path ? `${label(path)}: ` : ""}unknown parameter '${key}'. Valid parameters: ${specs.map((s) => s.name).join(", ") || "(none)"}.`);
    }
  }
  for (const spec of specs) {
    const nested = path ? `${path}.${spec.name}` : spec.name;
    const result = validateValue(spec, raw[spec.name], nested, mode, issues);
    if (result !== undefined) out[spec.name] = result;
  }
  return out;
}

export function validateParams(
  specs: ParamSpec[],
  raw: unknown,
  mode: ValidationMode
): { value: Record<string, unknown>; issues: string[] } {
  const issues: string[] = [];
  if (raw === undefined || raw === null) raw = {};
  if (!isPlainObject(raw)) return { value: {}, issues: ["parameters must be an object."] };
  const value = validateObject(specs, raw, "", mode, issues, false);
  return { value, issues };
}

export type ParamDoc = {
  name: string;
  type: string;
  required: boolean;
  default?: unknown;
  options?: readonly string[];
  description: string;
  fields?: ParamDoc[];
  items?: ParamDoc | null;
  example?: unknown;
};

export function describeParams(specs: ParamSpec[]): ParamDoc[] {
  return specs.map((spec) => ({
    name: spec.name,
    type: spec.type,
    required: spec.required === true && spec.default === undefined,
    ...(spec.default !== undefined ? { default: spec.default } : {}),
    ...(spec.options ? { options: spec.options } : {}),
    description: spec.description,
    ...(spec.fields ? { fields: describeParams(spec.fields) } : {}),
    ...(spec.items ? { items: describeParams([spec.items])[0] ?? null } : {}),
    ...(spec.example !== undefined ? { example: spec.example } : {}),
  }));
}
