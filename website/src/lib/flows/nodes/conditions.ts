import { FlowDate } from "../datetime";
import { safeRegExp, stringify } from "../expr";
import { FlowError } from "../types";
import { p, type ParamSpec } from "../params";

export const CONDITION_OPERATORS = [
  "equals",
  "notEquals",
  "contains",
  "notContains",
  "startsWith",
  "endsWith",
  "matches",
  "gt",
  "gte",
  "lt",
  "lte",
  "between",
  "isEmpty",
  "isNotEmpty",
  "exists",
  "notExists",
  "isTrue",
  "isFalse",
  "inList",
  "notInList",
  "before",
  "after",
] as const;

export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

export type Condition = {
  left: unknown;
  operator: ConditionOperator;
  right?: unknown;
  caseSensitive?: boolean;
};

export function conditionsSpec(): ParamSpec[] {
  return [
    p.list(
      "conditions",
      "What to check. Each entry compares `left` with `right` using `operator`. Put {{ expressions }} in left/right, e.g. left \"{{ $json.total }}\", operator \"gt\", right 100.",
      p.obj("condition", "One comparison", [
        p.json("left", "The value to test, usually an expression such as {{ $json.status }}."),
        p.oneOf("operator", CONDITION_OPERATORS, "How to compare.", { default: "equals" }),
        p.json("right", "The value to compare against. Not used by isEmpty, isNotEmpty, exists, notExists, isTrue, isFalse. For between use [low, high]; for inList use a list or comma-separated text."),
        p.bool("caseSensitive", "Compare text exactly as written.", { default: false }),
      ]),
      { required: true, min: 1, max: 20 }
    ),
    p.oneOf("combinator", ["and", "or"], "and: every condition must hold. or: any one is enough.", { default: "and" }),
  ];
}

function isEmptyValue(value: unknown): boolean {
  if (value === null || value === undefined || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.keys(value as object).length === 0;
  return false;
}

function normText(value: unknown, caseSensitive: boolean) {
  const text = stringify(value);
  return caseSensitive ? text : text.toLowerCase();
}

function numeric(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value.replace(/,/g, ""));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function looksLikeDate(value: unknown) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value);
}

function equalValues(a: unknown, b: unknown, caseSensitive: boolean): boolean {
  if (a === b) return true;
  const na = numeric(a);
  const nb = numeric(b);
  if (na !== null && nb !== null && (typeof a === "number" || typeof b === "number" || (typeof a === "string" && typeof b === "string"))) {
    return na === nb;
  }
  if (typeof a === "boolean" || typeof b === "boolean") {
    return normText(a, false) === normText(b, false);
  }
  if (typeof a === "object" && a !== null && typeof b === "object" && b !== null) {
    return stringify(a) === stringify(b);
  }
  if (a === null || a === undefined || b === null || b === undefined) {
    return (a === null || a === undefined) && (b === null || b === undefined);
  }
  return normText(a, caseSensitive) === normText(b, caseSensitive);
}

function toList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") return value.split(",").map((entry) => entry.trim()).filter((entry) => entry !== "");
  return value === undefined || value === null ? [] : [value];
}

function compare(a: unknown, b: unknown): number {
  const na = numeric(a);
  const nb = numeric(b);
  if (na !== null && nb !== null) return na - nb;
  if (looksLikeDate(a) && looksLikeDate(b)) {
    const da = FlowDate.from(a);
    const db = FlowDate.from(b);
    if (da && db) return da.ms - db.ms;
  }
  return stringify(a).localeCompare(stringify(b));
}

export function evaluateCondition(condition: Condition): boolean {
  const { left, right } = condition;
  const caseSensitive = condition.caseSensitive === true;
  switch (condition.operator) {
    case "equals": return equalValues(left, right, caseSensitive);
    case "notEquals": return !equalValues(left, right, caseSensitive);
    case "contains":
      if (Array.isArray(left)) return left.some((entry) => equalValues(entry, right, caseSensitive));
      return normText(left, caseSensitive).includes(normText(right, caseSensitive));
    case "notContains":
      if (Array.isArray(left)) return !left.some((entry) => equalValues(entry, right, caseSensitive));
      return !normText(left, caseSensitive).includes(normText(right, caseSensitive));
    case "startsWith": return normText(left, caseSensitive).startsWith(normText(right, caseSensitive));
    case "endsWith": return normText(left, caseSensitive).endsWith(normText(right, caseSensitive));
    case "matches": {
      const text = stringify(left);
      if (text.length > 200_000) throw new FlowError("node", "Text is too large for a pattern match.");
      return safeRegExp(stringify(right), caseSensitive ? "" : "i").test(text);
    }
    case "gt": return compare(left, right) > 0;
    case "gte": return compare(left, right) >= 0;
    case "lt": return compare(left, right) < 0;
    case "lte": return compare(left, right) <= 0;
    case "between": {
      const range = toList(right);
      if (range.length !== 2) throw new FlowError("node", "between needs a right value like [low, high].");
      return compare(left, range[0]) >= 0 && compare(left, range[1]) <= 0;
    }
    case "isEmpty": return isEmptyValue(left);
    case "isNotEmpty": return !isEmptyValue(left);
    case "exists": return left !== undefined && left !== null;
    case "notExists": return left === undefined || left === null;
    case "isTrue": return left === true || (typeof left === "string" && ["true", "1", "yes"].includes(left.trim().toLowerCase())) || left === 1;
    case "isFalse": return left === false || (typeof left === "string" && ["false", "0", "no"].includes(left.trim().toLowerCase())) || left === 0;
    case "inList": return toList(right).some((entry) => equalValues(left, entry, caseSensitive));
    case "notInList": return !toList(right).some((entry) => equalValues(left, entry, caseSensitive));
    case "before": {
      const a = FlowDate.from(left);
      const b = FlowDate.from(right);
      if (!a || !b) throw new FlowError("node", "before needs two dates.");
      return a.ms < b.ms;
    }
    case "after": {
      const a = FlowDate.from(left);
      const b = FlowDate.from(right);
      if (!a || !b) throw new FlowError("node", "after needs two dates.");
      return a.ms > b.ms;
    }
  }
}

export function evaluateConditions(conditions: Condition[], combinator: "and" | "or"): boolean {
  if (conditions.length === 0) return true;
  return combinator === "or"
    ? conditions.some((c) => evaluateCondition(c))
    : conditions.every((c) => evaluateCondition(c));
}
