import { FLOW_LIMITS } from "../limits";
import { isBlockedKey, sizeOf } from "../json";
import {
  ExpressionError,
  evaluateAst,
  stringify,
  toPlainValue,
  type ExprScope,
} from "./evaluate";
import { ExpressionSyntaxError, parseExpressionSource, type Ast } from "./parse";

export {
  ExpressionError,
  Namespace,
  assertSafeRegex,
  createExpressionHelpers,
  safeRegExp,
  stringify,
  trustFunction,
} from "./evaluate";
export type { ExprScope } from "./evaluate";
export { ExpressionSyntaxError } from "./parse";

type Piece = { literal: string } | { expr: string };

/**
 * Splits text into literal and `{{ expression }}` pieces. `\{{` writes a
 * literal `{{`. An opening `{{` with no closing `}}` is an error rather than
 * silent literal text, because that is almost always a typo.
 */
export function splitTemplate(text: string): Piece[] {
  const pieces: Piece[] = [];
  let literal = "";
  let i = 0;
  while (i < text.length) {
    if (text.startsWith("\\{{", i)) {
      literal += "{{";
      i += 3;
      continue;
    }
    if (text.startsWith("{{", i)) {
      let j = i + 2;
      let depth = 0;
      let quote: string | null = null;
      let end = -1;
      while (j < text.length) {
        const c = text[j];
        if (quote) {
          if (c === "\\") { j += 2; continue; }
          if (c === quote) quote = null;
        } else if (c === "'" || c === '"' || c === "`") {
          quote = c;
        } else if (c === "{") {
          depth += 1;
        } else if (c === "}") {
          if (depth === 0 && text[j + 1] === "}") { end = j; break; }
          if (depth > 0) depth -= 1;
        }
        j += 1;
      }
      if (end < 0) throw new ExpressionError("An expression opened with '{{' is missing its closing '}}'.");
      if (literal) { pieces.push({ literal }); literal = ""; }
      pieces.push({ expr: text.slice(i + 2, end).trim() });
      i = end + 2;
      continue;
    }
    literal += text[i];
    i += 1;
  }
  if (literal) pieces.push({ literal });
  return pieces;
}

export function containsExpression(text: string): boolean {
  if (!text.includes("{{")) return false;
  try {
    return splitTemplate(text).some((piece) => "expr" in piece);
  } catch {
    return true;
  }
}

function runSource(source: string, scope: ExprScope): unknown {
  let ast: Ast;
  try {
    ast = parseExpressionSource(source);
  } catch (error) {
    if (error instanceof ExpressionSyntaxError) {
      throw new ExpressionError(`Expression "${source.slice(0, 120)}" is invalid: ${error.message}`);
    }
    throw error;
  }
  try {
    return evaluateAst(ast, scope);
  } catch (error) {
    if (error instanceof ExpressionError) {
      throw new ExpressionError(`Expression "${source.slice(0, 120)}" failed: ${error.message}`);
    }
    throw error;
  }
}

/** Evaluates one bare expression (no braces). Used by conditions and the Set node. */
export function evaluateExpression(source: string, scope: ExprScope): unknown {
  return toPlainValue(runSource(source, scope));
}

/**
 * Resolves a text value. A string that is exactly one `{{ expr }}` keeps the
 * expression's type; mixed text is concatenated into a string.
 */
export function interpolate(text: string, scope: ExprScope): unknown {
  if (!text.includes("{{")) return text;
  const pieces = splitTemplate(text);
  if (pieces.length === 1 && "expr" in pieces[0]) {
    return toPlainValue(runSource(pieces[0].expr, scope));
  }
  let out = "";
  for (const piece of pieces) {
    out += "literal" in piece ? piece.literal : stringify(toPlainValue(runSource(piece.expr, scope)));
    if (out.length > FLOW_LIMITS.maxStringBytes) {
      throw new ExpressionError("Expanded text is too large.");
    }
  }
  return out;
}

/** Deeply resolves every string inside a parameter tree. Keys are never evaluated. */
export function resolveValue(value: unknown, scope: ExprScope, depth = 0): unknown {
  if (depth > 24) throw new ExpressionError("Parameters are nested too deeply.");
  if (typeof value === "string") return interpolate(value, scope);
  if (Array.isArray(value)) return value.map((entry) => resolveValue(entry, scope, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (isBlockedKey(key)) continue;
      out[key] = resolveValue(entry, scope, depth + 1);
    }
    return out;
  }
  return value;
}

/** Every `{{ }}` source inside a parameter tree, with its path for error messages. */
export function collectExpressions(
  value: unknown,
  path = "",
  out: Array<{ path: string; source: string }> = []
): Array<{ path: string; source: string }> {
  if (typeof value === "string") {
    if (value.includes("{{")) {
      try {
        for (const piece of splitTemplate(value)) {
          if ("expr" in piece) out.push({ path, source: piece.expr });
        }
      } catch (error) {
        out.push({ path, source: `\u0000${error instanceof Error ? error.message : "invalid template"}` });
      }
    }
  } else if (Array.isArray(value)) {
    value.forEach((entry, index) => collectExpressions(entry, `${path}[${index}]`, out));
  } else if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      collectExpressions(entry, path ? `${path}.${key}` : key, out);
    }
  }
  return out;
}

/** Syntax problems in a parameter tree, found without running anything. */
export function validateExpressionSyntax(value: unknown): string[] {
  const issues: string[] = [];
  for (const { path, source } of collectExpressions(value)) {
    const where = path ? `'${path}'` : "a parameter";
    if (source.startsWith("\u0000")) {
      issues.push(`${where}: ${source.slice(1)}`);
      continue;
    }
    try {
      parseExpressionSource(source);
    } catch (error) {
      issues.push(`${where}: expression "${source.slice(0, 80)}" is invalid — ${error instanceof Error ? error.message : "syntax error"}`);
    }
  }
  return issues;
}

function walk(node: Ast, visit: (node: Ast) => void) {
  visit(node);
  switch (node.t) {
    case "member": walk(node.obj, visit); if (node.computed) walk(node.prop, visit); break;
    case "call": walk(node.callee, visit); node.args.forEach((arg) => walk(arg, visit)); break;
    case "chain": walk(node.expr, visit); break;
    case "unary": walk(node.arg, visit); break;
    case "bin": case "logic": walk(node.l, visit); walk(node.r, visit); break;
    case "cond": walk(node.test, visit); walk(node.a, visit); walk(node.b, visit); break;
    case "array": node.items.forEach((item) => walk(item, visit)); break;
    case "object": node.props.forEach((prop) => { walk(prop.key, visit); walk(prop.value, visit); }); break;
    case "tpl": node.exprs.forEach((expr) => walk(expr, visit)); break;
    case "arrow": walk(node.body, visit); break;
    default: break;
  }
}

/**
 * Names of other nodes an expression reads through `$("Name")` or
 * `$node["Name"]`. Dynamic lookups cannot be known ahead of time and are
 * ignored; the engine still resolves them safely at run time.
 */
export function referencedNodeNames(value: unknown): Set<string> {
  const names = new Set<string>();
  for (const { source } of collectExpressions(value)) {
    if (source.startsWith("\u0000")) continue;
    let ast: Ast;
    try { ast = parseExpressionSource(source); } catch { continue; }
    walk(ast, (node) => {
      if (node.t === "call" && node.callee.t === "id" && node.callee.name === "$") {
        const first = node.args[0];
        if (first && first.t === "lit" && typeof first.v === "string") names.add(first.v);
      }
      if (node.t === "member" && node.obj.t === "id" && node.obj.name === "$node" && node.name) {
        names.add(node.name);
      }
    });
  }
  return names;
}

/** A guard for resolved parameter size; resolved data can be larger than the template. */
export function assertResolvedSize(value: unknown, label: string) {
  if (sizeOf(value) > FLOW_LIMITS.maxParameterBytes * 4) {
    throw new ExpressionError(`${label} is too large after expressions were applied.`);
  }
}
