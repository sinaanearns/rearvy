import { FLOW_LIMITS } from "../limits";

/**
 * Lexer and parser for the expression language used inside `{{ ... }}`.
 *
 * It is a deliberately small, side-effect-free subset of JavaScript: literals,
 * member access, calls, arrow functions, operators, ternaries, template
 * strings and regex literals. There is no assignment, `new`, `this`, statement
 * or loop, so an expression can read and combine data but never change it.
 */

export class ExpressionSyntaxError extends Error {
  constructor(message: string, readonly position: number) {
    super(message);
    this.name = "ExpressionSyntaxError";
  }
}

export type Ast =
  | { t: "lit"; v: unknown }
  | { t: "id"; name: string }
  | { t: "member"; obj: Ast; prop: Ast; computed: boolean; optional: boolean; name: string | null }
  | { t: "call"; callee: Ast; args: Ast[]; optional: boolean }
  | { t: "chain"; expr: Ast }
  | { t: "unary"; op: string; arg: Ast }
  | { t: "bin"; op: string; l: Ast; r: Ast }
  | { t: "logic"; op: "&&" | "||" | "??"; l: Ast; r: Ast }
  | { t: "cond"; test: Ast; a: Ast; b: Ast }
  | { t: "array"; items: Ast[] }
  | { t: "object"; props: Array<{ key: Ast; value: Ast }> }
  | { t: "tpl"; quasis: string[]; exprs: Ast[] }
  | { t: "arrow"; params: string[]; body: Ast }
  | { t: "regex"; source: string; flags: string };

type Token =
  | { k: "num"; v: number; pos: number }
  | { k: "str"; v: string; pos: number }
  | { k: "tpl"; quasis: string[]; sources: string[]; pos: number }
  | { k: "regex"; source: string; flags: string; pos: number }
  | { k: "id"; v: string; pos: number }
  | { k: "p"; v: string; pos: number }
  | { k: "eof"; pos: number };

const PUNCTUATORS = [
  "===", "!==", "**", "=>", "?.", "??", "&&", "||", "==", "!=", "<=", ">=",
  "+", "-", "*", "/", "%", "<", ">", "!", "?", ":", ",", ".", "(", ")", "[", "]", "{", "}",
];

const KEYWORD_OPERATORS = new Set(["typeof"]);
const FORBIDDEN_WORDS = new Set([
  "new", "this", "function", "class", "var", "let", "const", "return", "delete",
  "void", "await", "async", "yield", "import", "export", "throw", "try", "catch",
  "if", "else", "for", "while", "do", "switch", "with", "super", "in", "instanceof",
]);

function isIdStart(ch: string) {
  return /[A-Za-z_$]/.test(ch);
}
function isIdPart(ch: string) {
  return /[A-Za-z0-9_$]/.test(ch);
}

function readEscape(src: string, index: number): { text: string; next: number } {
  const ch = src[index];
  switch (ch) {
    case "n": return { text: "\n", next: index + 1 };
    case "t": return { text: "\t", next: index + 1 };
    case "r": return { text: "\r", next: index + 1 };
    case "b": return { text: "\b", next: index + 1 };
    case "f": return { text: "\f", next: index + 1 };
    case "0": return { text: "\0", next: index + 1 };
    case "x": {
      const hex = src.slice(index + 1, index + 3);
      if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new ExpressionSyntaxError("Invalid \\x escape.", index);
      return { text: String.fromCharCode(parseInt(hex, 16)), next: index + 3 };
    }
    case "u": {
      const hex = src.slice(index + 1, index + 5);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new ExpressionSyntaxError("Invalid \\u escape.", index);
      return { text: String.fromCharCode(parseInt(hex, 16)), next: index + 5 };
    }
    default:
      return { text: ch ?? "", next: index + 1 };
  }
}

/** Finds the `}` that closes a `${` template substitution, honouring nested strings. */
function findSubstitutionEnd(src: string, start: number): number {
  let depth = 1;
  let i = start;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      i += 1;
      while (i < src.length && src[i] !== quote) {
        if (src[i] === "\\") i += 1;
        if (quote === "`" && src[i] === "$" && src[i + 1] === "{") {
          i = findSubstitutionEnd(src, i + 2);
        }
        i += 1;
      }
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  throw new ExpressionSyntaxError("Unterminated template substitution.", start);
}

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const last = () => tokens[tokens.length - 1];
  const endsValue = () => {
    const prev = last();
    if (!prev) return false;
    if (prev.k === "num" || prev.k === "str" || prev.k === "tpl" || prev.k === "regex") return true;
    if (prev.k === "id") return !KEYWORD_OPERATORS.has(prev.v);
    return prev.k === "p" && (prev.v === ")" || prev.v === "]" || prev.v === "}");
  };

  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i += 1; continue; }

    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(src[i + 1] ?? "") && !endsValue())) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw new ExpressionSyntaxError("Invalid number.", i);
      tokens.push({ k: "num", v: Number(m[0]), pos: i });
      i += m[0].length;
      continue;
    }

    if (isIdStart(ch)) {
      let j = i + 1;
      while (j < src.length && isIdPart(src[j])) j += 1;
      tokens.push({ k: "id", v: src.slice(i, j), pos: i });
      i = j;
      continue;
    }

    if (ch === "'" || ch === '"') {
      let out = "";
      let j = i + 1;
      while (j < src.length && src[j] !== ch) {
        if (src[j] === "\\") {
          const esc = readEscape(src, j + 1);
          out += esc.text;
          j = esc.next;
        } else {
          out += src[j];
          j += 1;
        }
      }
      if (j >= src.length) throw new ExpressionSyntaxError("Unterminated string.", i);
      tokens.push({ k: "str", v: out, pos: i });
      i = j + 1;
      continue;
    }

    if (ch === "`") {
      const quasis: string[] = [];
      const sources: string[] = [];
      let current = "";
      let j = i + 1;
      while (j < src.length && src[j] !== "`") {
        if (src[j] === "\\") {
          const esc = readEscape(src, j + 1);
          current += esc.text;
          j = esc.next;
        } else if (src[j] === "$" && src[j + 1] === "{") {
          const end = findSubstitutionEnd(src, j + 2);
          quasis.push(current);
          current = "";
          sources.push(src.slice(j + 2, end));
          j = end + 1;
        } else {
          current += src[j];
          j += 1;
        }
      }
      if (j >= src.length) throw new ExpressionSyntaxError("Unterminated template string.", i);
      quasis.push(current);
      tokens.push({ k: "tpl", quasis, sources, pos: i });
      i = j + 1;
      continue;
    }

    if (ch === "/" && !endsValue()) {
      let j = i + 1;
      let inClass = false;
      while (j < src.length) {
        const c = src[j];
        if (c === "\\") { j += 2; continue; }
        if (c === "[") inClass = true;
        else if (c === "]") inClass = false;
        else if (c === "/" && !inClass) break;
        j += 1;
      }
      if (j >= src.length) throw new ExpressionSyntaxError("Unterminated regular expression.", i);
      const source = src.slice(i + 1, j);
      let k = j + 1;
      while (k < src.length && /[a-z]/.test(src[k])) k += 1;
      tokens.push({ k: "regex", source, flags: src.slice(j + 1, k), pos: i });
      i = k;
      continue;
    }

    let matched: string | null = null;
    for (const punct of PUNCTUATORS) {
      if (src.startsWith(punct, i)) { matched = punct; break; }
    }
    if (!matched) throw new ExpressionSyntaxError(`Unexpected character '${ch}'.`, i);
    // `a ?.5 : 1` is a ternary, not an optional chain.
    if (matched === "?." && /[0-9]/.test(src[i + 2] ?? "")) matched = "?";
    if (matched === "=" ) throw new ExpressionSyntaxError("Assignment is not allowed in expressions.", i);
    tokens.push({ k: "p", v: matched, pos: i });
    i += matched.length;
  }
  tokens.push({ k: "eof", pos: src.length });
  return tokens;
}

class Parser {
  private index = 0;
  private depth = 0;

  constructor(private readonly tokens: Token[], private readonly src: string) {}

  private get tok() { return this.tokens[this.index]; }
  private peek(offset = 1) { return this.tokens[Math.min(this.index + offset, this.tokens.length - 1)]; }
  private next() { return this.tokens[this.index++]; }

  private isPunct(value: string, token: Token = this.tok) {
    return token.k === "p" && token.v === value;
  }

  private expectPunct(value: string) {
    if (!this.isPunct(value)) {
      throw new ExpressionSyntaxError(`Expected '${value}'.`, this.tok.pos);
    }
    this.index += 1;
  }

  parse(): Ast {
    const ast = this.expression();
    if (this.tok.k !== "eof") {
      throw new ExpressionSyntaxError("Unexpected token after the end of the expression.", this.tok.pos);
    }
    return ast;
  }

  private enter() {
    this.depth += 1;
    if (this.depth > FLOW_LIMITS.maxExpressionDepth) {
      throw new ExpressionSyntaxError("Expression is nested too deeply.", this.tok.pos);
    }
  }

  private leave() { this.depth -= 1; }

  private expression(): Ast {
    this.enter();
    try {
      const arrow = this.tryArrow();
      if (arrow) return arrow;
      const test = this.nullish();
      if (this.isPunct("?")) {
        this.index += 1;
        const a = this.expression();
        this.expectPunct(":");
        const b = this.expression();
        return { t: "cond", test, a, b };
      }
      return test;
    } finally {
      this.leave();
    }
  }

  private tryArrow(): Ast | null {
    const t = this.tok;
    if (t.k === "id" && this.isPunct("=>", this.peek())) {
      this.index += 2;
      return { t: "arrow", params: [t.v], body: this.expression() };
    }
    if (this.isPunct("(")) {
      let depth = 0;
      let j = this.index;
      for (; j < this.tokens.length; j += 1) {
        const tk = this.tokens[j];
        if (tk.k === "p" && tk.v === "(") depth += 1;
        else if (tk.k === "p" && tk.v === ")") {
          depth -= 1;
          if (depth === 0) break;
        } else if (tk.k === "eof") return null;
      }
      const after = this.tokens[j + 1];
      if (!after || !this.isPunct("=>", after)) return null;
      this.index += 1;
      const params: string[] = [];
      while (!this.isPunct(")")) {
        const p = this.next();
        if (p.k !== "id") throw new ExpressionSyntaxError("Expected a parameter name.", p.pos);
        params.push(p.v);
        if (this.isPunct(",")) this.index += 1;
        else if (!this.isPunct(")")) throw new ExpressionSyntaxError("Expected ',' or ')'.", this.tok.pos);
      }
      this.index += 2; // ")" and "=>"
      return { t: "arrow", params, body: this.expression() };
    }
    return null;
  }

  private nullish(): Ast {
    let left = this.or();
    while (this.isPunct("??")) {
      this.index += 1;
      left = { t: "logic", op: "??", l: left, r: this.or() };
    }
    return left;
  }

  private or(): Ast {
    let left = this.and();
    while (this.isPunct("||")) {
      this.index += 1;
      left = { t: "logic", op: "||", l: left, r: this.and() };
    }
    return left;
  }

  private and(): Ast {
    let left = this.equality();
    while (this.isPunct("&&")) {
      this.index += 1;
      left = { t: "logic", op: "&&", l: left, r: this.equality() };
    }
    return left;
  }

  private equality(): Ast {
    let left = this.relational();
    while (this.tok.k === "p" && ["==", "!=", "===", "!=="].includes(this.tok.v)) {
      const op = (this.next() as { v: string }).v;
      left = { t: "bin", op, l: left, r: this.relational() };
    }
    return left;
  }

  private relational(): Ast {
    let left = this.additive();
    while (this.tok.k === "p" && ["<", ">", "<=", ">="].includes(this.tok.v)) {
      const op = (this.next() as { v: string }).v;
      left = { t: "bin", op, l: left, r: this.additive() };
    }
    return left;
  }

  private additive(): Ast {
    let left = this.multiplicative();
    while (this.tok.k === "p" && (this.tok.v === "+" || this.tok.v === "-")) {
      const op = (this.next() as { v: string }).v;
      left = { t: "bin", op, l: left, r: this.multiplicative() };
    }
    return left;
  }

  private multiplicative(): Ast {
    let left = this.exponent();
    while (this.tok.k === "p" && ["*", "/", "%"].includes(this.tok.v)) {
      const op = (this.next() as { v: string }).v;
      left = { t: "bin", op, l: left, r: this.exponent() };
    }
    return left;
  }

  private exponent(): Ast {
    const base = this.unary();
    if (this.isPunct("**")) {
      this.index += 1;
      return { t: "bin", op: "**", l: base, r: this.exponent() };
    }
    return base;
  }

  private unary(): Ast {
    const t = this.tok;
    if (t.k === "p" && (t.v === "!" || t.v === "-" || t.v === "+")) {
      this.index += 1;
      this.enter();
      try {
        return { t: "unary", op: t.v, arg: this.unary() };
      } finally {
        this.leave();
      }
    }
    if (t.k === "id" && t.v === "typeof") {
      this.index += 1;
      return { t: "unary", op: "typeof", arg: this.unary() };
    }
    return this.postfix();
  }

  private postfix(): Ast {
    let node = this.primary();
    let optional = false;
    for (;;) {
      if (this.isPunct(".")) {
        this.index += 1;
        const name = this.next();
        if (name.k !== "id") throw new ExpressionSyntaxError("Expected a property name.", name.pos);
        node = { t: "member", obj: node, prop: { t: "lit", v: name.v }, computed: false, optional: false, name: name.v };
      } else if (this.isPunct("?.")) {
        this.index += 1;
        optional = true;
        if (this.isPunct("(")) {
          node = { t: "call", callee: node, args: this.args(), optional: true };
        } else if (this.isPunct("[")) {
          this.index += 1;
          const prop = this.expression();
          this.expectPunct("]");
          node = { t: "member", obj: node, prop, computed: true, optional: true, name: null };
        } else {
          const name = this.next();
          if (name.k !== "id") throw new ExpressionSyntaxError("Expected a property name.", name.pos);
          node = { t: "member", obj: node, prop: { t: "lit", v: name.v }, computed: false, optional: true, name: name.v };
        }
      } else if (this.isPunct("[")) {
        this.index += 1;
        const prop = this.expression();
        this.expectPunct("]");
        node = {
          t: "member",
          obj: node,
          prop,
          computed: true,
          optional: false,
          name: prop.t === "lit" && typeof prop.v === "string" ? prop.v : null,
        };
      } else if (this.isPunct("(")) {
        node = { t: "call", callee: node, args: this.args(), optional: false };
      } else {
        break;
      }
    }
    return optional ? { t: "chain", expr: node } : node;
  }

  private args(): Ast[] {
    this.expectPunct("(");
    const out: Ast[] = [];
    while (!this.isPunct(")")) {
      out.push(this.expression());
      if (this.isPunct(",")) this.index += 1;
      else if (!this.isPunct(")")) throw new ExpressionSyntaxError("Expected ',' or ')'.", this.tok.pos);
    }
    this.index += 1;
    if (out.length > 16) throw new ExpressionSyntaxError("Too many arguments.", this.tok.pos);
    return out;
  }

  private primary(): Ast {
    const t = this.next();
    switch (t.k) {
      case "num": return { t: "lit", v: t.v };
      case "str": return { t: "lit", v: t.v };
      case "regex": return { t: "regex", source: t.source, flags: t.flags };
      case "tpl":
        return {
          t: "tpl",
          quasis: t.quasis,
          exprs: t.sources.map((source) => parseExpressionSource(source)),
        };
      case "id":
        if (t.v === "true") return { t: "lit", v: true };
        if (t.v === "false") return { t: "lit", v: false };
        if (t.v === "null") return { t: "lit", v: null };
        if (t.v === "undefined") return { t: "lit", v: undefined };
        if (FORBIDDEN_WORDS.has(t.v)) {
          throw new ExpressionSyntaxError(`'${t.v}' is not allowed in expressions.`, t.pos);
        }
        return { t: "id", name: t.v };
      case "p":
        if (t.v === "(") {
          const inner = this.expression();
          this.expectPunct(")");
          return inner;
        }
        if (t.v === "[") {
          const items: Ast[] = [];
          while (!this.isPunct("]")) {
            items.push(this.expression());
            if (this.isPunct(",")) this.index += 1;
            else if (!this.isPunct("]")) throw new ExpressionSyntaxError("Expected ',' or ']'.", this.tok.pos);
          }
          this.index += 1;
          if (items.length > 500) throw new ExpressionSyntaxError("Array literal is too large.", t.pos);
          return { t: "array", items };
        }
        if (t.v === "{") {
          const props: Array<{ key: Ast; value: Ast }> = [];
          while (!this.isPunct("}")) {
            const keyTok = this.next();
            let key: Ast;
            if (keyTok.k === "id" || keyTok.k === "str") {
              key = { t: "lit", v: keyTok.v };
            } else if (keyTok.k === "num") {
              key = { t: "lit", v: String(keyTok.v) };
            } else if (keyTok.k === "p" && keyTok.v === "[") {
              key = this.expression();
              this.expectPunct("]");
            } else {
              throw new ExpressionSyntaxError("Expected a property name.", keyTok.pos);
            }
            let value: Ast;
            if (this.isPunct(":")) {
              this.index += 1;
              value = this.expression();
            } else if (keyTok.k === "id") {
              value = { t: "id", name: keyTok.v }; // { a } shorthand
            } else {
              throw new ExpressionSyntaxError("Expected ':'.", this.tok.pos);
            }
            props.push({ key, value });
            if (this.isPunct(",")) this.index += 1;
            else if (!this.isPunct("}")) throw new ExpressionSyntaxError("Expected ',' or '}'.", this.tok.pos);
          }
          this.index += 1;
          if (props.length > 200) throw new ExpressionSyntaxError("Object literal is too large.", t.pos);
          return { t: "object", props };
        }
        throw new ExpressionSyntaxError(`Unexpected '${t.v}'.`, t.pos);
      case "eof":
        throw new ExpressionSyntaxError("Unexpected end of expression.", t.pos);
    }
  }
}

const astCache = new Map<string, Ast>();

export function parseExpressionSource(source: string): Ast {
  const cached = astCache.get(source);
  if (cached) return cached;
  if (source.length > FLOW_LIMITS.maxExpressionLength) {
    throw new ExpressionSyntaxError(
      `Expression is longer than ${FLOW_LIMITS.maxExpressionLength} characters.`,
      0
    );
  }
  if (!source.trim()) throw new ExpressionSyntaxError("Expression is empty.", 0);
  const ast = new Parser(tokenize(source), source).parse();
  if (astCache.size >= 500) {
    const oldest = astCache.keys().next().value;
    if (oldest !== undefined) astCache.delete(oldest);
  }
  astCache.set(source, ast);
  return ast;
}
