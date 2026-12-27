import assert from "node:assert/strict";
import test from "node:test";

import { FlowDate } from "../datetime";
import {
  containsExpression,
  createExpressionHelpers,
  evaluateExpression,
  interpolate,
  referencedNodeNames,
  resolveValue,
  splitTemplate,
  validateExpressionSyntax,
} from "./index";

function scope(json: Record<string, unknown> = {}) {
  return { $json: json, ...createExpressionHelpers("UTC") };
}

const ev = (source: string, json: Record<string, unknown> = {}) =>
  evaluateExpression(source, scope(json));

test("arithmetic, precedence and string concatenation follow JavaScript", () => {
  assert.equal(ev("1 + 2 * 3"), 7);
  assert.equal(ev("(1 + 2) * 3"), 9);
  assert.equal(ev("2 ** 3 ** 2"), 512);
  assert.equal(ev("10 % 4"), 2);
  assert.equal(ev("'a' + 1"), "a1");
  assert.equal(ev("-$json.n", { n: 4 }), -4);
  assert.equal(ev("`total: ${$json.a + $json.b}`", { a: 2, b: 3 }), "total: 5");
});

test("member access, optional chaining and nullish coalescing", () => {
  const data = { user: { name: "Ada", tags: ["a", "b"] }, none: null };
  assert.equal(ev("$json.user.name", data), "Ada");
  assert.equal(ev("$json.user.tags[1]", data), "b");
  assert.equal(ev("$json['user']['name']", data), "Ada");
  assert.equal(ev("$json.none?.x", data), undefined);
  assert.equal(ev("$json.none?.x?.y.z", data), undefined);
  assert.equal(ev("$json.none ?? 'fallback'", data), "fallback");
  assert.equal(ev("$json.missing ?? 0", data), 0);
  assert.throws(() => ev("$json.none.x", data), /Cannot read 'x' of null/);
});

test("conditions, logic and ternaries", () => {
  assert.equal(ev("$json.n > 3 ? 'big' : 'small'", { n: 5 }), "big");
  assert.equal(ev("$json.a && $json.b", { a: 1, b: 0 }), 0);
  assert.equal(ev("$json.a || 'x'", { a: "" }), "x");
  assert.equal(ev("!$json.a", { a: 0 }), true);
  assert.equal(ev("$json.a === 1", { a: 1 }), true);
  assert.equal(ev("$json.a !== 1", { a: 2 }), true);
  assert.equal(ev("typeof $json.a", { a: "s" }), "string");
  assert.equal(ev("typeof $json.nope"), "undefined");
});

test("deep equality compares arrays and objects by value", () => {
  assert.equal(ev("$json.a === [1, 2]", { a: [1, 2] }), true);
  assert.equal(ev("$json.a === {x: 1}", { a: { x: 1 } }), true);
  assert.equal(ev("$json.a === [1, 3]", { a: [1, 2] }), false);
});

test("string methods", () => {
  assert.equal(ev("'Hello'.toUpperCase()"), "HELLO");
  assert.equal(ev("'  x '.trim()"), "x");
  assert.equal(ev("'a,b,c'.split(',').length"), 3);
  assert.deepEqual(ev("'a,b,c'.split(',')"), ["a", "b", "c"]);
  assert.equal(ev("'hello world'.replace('world', 'there')"), "hello there");
  assert.equal(ev("'a-b-c'.replaceAll('-', '+')"), "a+b+c");
  assert.equal(ev("'abc123'.replace(/[0-9]+/g, '#')"), "abc#");
  assert.deepEqual(ev("'order 42 and 7'.match(/\\d+/g)"), ["42", "7"]);
  assert.equal(ev("'a@b.com'.extractEmail()"), "a@b.com");
  assert.equal(ev("'hello world'.toTitleCase()"), "Hello World");
  assert.equal(ev("'abc'.padStart(5, '0')"), "00abc");
  assert.equal(ev("'abc'.hash('sha256').length"), 64);
  assert.equal(ev("'<b>hi</b>'.stripTags()"), "hi");
});

test("array methods and lambdas", () => {
  const data = { items: [{ n: 1, p: 10 }, { n: 2, p: 20 }, { n: 3, p: 5 }] };
  assert.deepEqual(ev("$json.items.map(i => i.n)", data), [1, 2, 3]);
  assert.equal(ev("$json.items.filter(i => i.p > 8).length", data), 2);
  assert.equal(ev("$json.items.find(i => i.n === 2).p", data), 20);
  assert.equal(ev("$json.items.reduce((acc, i) => acc + i.p, 0)", data), 35);
  assert.equal(ev("$json.items.some(i => i.p < 6)", data), true);
  assert.equal(ev("$json.items.every(i => i.p < 6)", data), false);
  assert.deepEqual(ev("$json.items.pluck('n')", data), [1, 2, 3]);
  assert.equal(ev("$json.items.pluck('p').sum()", data), 35);
  assert.equal(ev("$json.items.sortBy('p', 'desc')[0].p", data), 20);
  assert.deepEqual(ev("[3, 1, 2].sort()"), [1, 2, 3]);
  assert.deepEqual(ev("[1, 1, 2].unique()"), [1, 2]);
  assert.deepEqual(ev("[[1, 2], [3]].flat()"), [1, 2, 3]);
  assert.deepEqual(ev("[1,2,3,4,5].chunk(2)"), [[1, 2], [3, 4], [5]]);
  assert.equal(ev("[1,2,3].includes(2)"), true);
  assert.equal(ev("[1,2,3].average()"), 2);
  assert.deepEqual(ev("$json.items.groupBy('n')", { items: [{ n: "a" }, { n: "b" }, { n: "a" }] }), {
    a: [{ n: "a" }, { n: "a" }],
    b: [{ n: "b" }],
  });
});

test("methods copy instead of mutating the source data", () => {
  const data = { list: [3, 1, 2] };
  ev("$json.list.sort()", data);
  ev("$json.list.reverse()", data);
  assert.deepEqual(data.list, [3, 1, 2]);
});

test("object methods and helpers", () => {
  const data = { a: 1, b: 2, c: { d: 3 } };
  assert.deepEqual(ev("$json.keys()", data), ["a", "b", "c"]);
  assert.deepEqual(ev("$json.pick('a', 'b')", data), { a: 1, b: 2 });
  assert.deepEqual(ev("$json.omit('a')", data), { b: 2, c: { d: 3 } });
  assert.equal(ev("$json.get('c.d')", data), 3);
  assert.equal(ev("$json.get('c.x', 'dflt')", data), "dflt");
  assert.equal(ev("$ifEmpty($json.q, 'none')", { q: "" }), "none");
  assert.equal(ev("$if($json.a > 0, 'pos', 'neg')", { a: 1 }), "pos");
  assert.equal(ev("$min(3, 1, 2)"), 1);
  assert.equal(ev("$max([3, 1, 2])"), 3);
  assert.deepEqual(ev("{ x: $json.a, ['k' + 1]: 2 }", { a: 9 }), { x: 9, k1: 2 });
});

test("globals: Math, JSON, Number, Object", () => {
  assert.equal(ev("Math.max(1, 5, 3)"), 5);
  assert.equal(ev("Math.round(2.5)"), 3);
  assert.equal(ev("Math.floor(-1.5)"), -2);
  assert.equal(ev("JSON.stringify({ a: 1 })"), '{"a":1}');
  assert.deepEqual(ev("JSON.parse('{\"a\":[1,2]}')"), { a: [1, 2] });
  assert.equal(ev("Number('42') + 1"), 43);
  assert.equal(ev("parseInt('12px')"), 12);
  assert.equal(ev("String(12)"), "12");
  assert.equal(ev("Array.isArray([1])"), true);
  assert.deepEqual(ev("Object.keys({ a: 1, b: 2 })"), ["a", "b"]);
  assert.equal(ev("(12.3456).round(2)"), 12.35);
  assert.equal(ev("(1234.5).toFixed(1)"), "1234.5");
});

test("dates: now, arithmetic, formatting and zones", () => {
  const out = evaluateExpression("$date('2026-03-31T10:00:00Z').plus({ months: 1 }).toISO()", scope());
  assert.equal(out, "2026-04-30T10:00:00.000Z");
  assert.equal(ev("$date('2026-10-02T09:05:00Z').format('yyyy-MM-dd HH:mm')"), "2026-10-02 09:05");
  assert.equal(ev("$date('2026-10-02T09:05:00Z').format('EEEE, MMMM d')"), "Friday, October 2");
  assert.equal(ev("$date('2026-10-02T09:05:00Z').weekday"), 5);
  assert.equal(ev("$date('2026-10-05T00:00:00Z').diff($date('2026-10-02T00:00:00Z'), 'days')"), 3);
  assert.equal(ev("$date('2026-10-02T09:05:00Z').startOf('day').toISO()"), "2026-10-02T00:00:00.000Z");
  assert.equal(ev("$date('2026-10-07T09:05:00Z').startOf('week').toISO()"), "2026-10-05T00:00:00.000Z");
  assert.equal(ev("$date('2026-10-02T09:05:00Z').isBefore('2026-10-03')"), true);
  assert.equal(ev("$date('2026-01-01T12:00:00Z').toZone('America/New_York').format('HH:mm ZZ')"), "07:00 -05:00");
  const now = (scope() as Record<string, unknown>).$now as FlowDate;
  assert.ok(Math.abs(now.ms - Date.now()) < 5_000);
});

test("local dates without an offset are read in the working zone", () => {
  const d = FlowDate.from("2026-07-01 09:00", "America/New_York");
  assert.equal(d?.toISO(), "2026-07-01T09:00:00.000-04:00");
  assert.equal(d?.toZone("UTC").toISO(), "2026-07-01T13:00:00.000Z");
});

test("day arithmetic keeps wall-clock time across daylight saving", () => {
  const before = FlowDate.from("2026-03-07T09:00:00-05:00", "America/New_York")!;
  const after = before.plus({ days: 1 });
  assert.equal(after.toISO(), "2026-03-08T09:00:00.000-04:00");
});

test("templates: typed single expressions, mixed text, escapes", () => {
  const s = scope({ n: 5, name: "Ada", list: [1, 2] });
  assert.equal(interpolate("{{ $json.n }}", s), 5);
  assert.deepEqual(interpolate("{{ $json.list }}", s), [1, 2]);
  assert.equal(interpolate("Hi {{ $json.name }}, n={{ $json.n }}", s), "Hi Ada, n=5");
  assert.equal(interpolate("\\{{ not an expression }}", s), "{{ not an expression }}");
  assert.equal(interpolate("plain", s), "plain");
  assert.equal(interpolate("{{ '}}' }}", s), "}}");
  assert.equal(interpolate("{{ {a: 1}.a }}", s), 1);
  assert.deepEqual(resolveValue({ a: "{{ $json.n }}", b: ["x{{ $json.name }}"], c: 3 }, s), {
    a: 5,
    b: ["xAda"],
    c: 3,
  });
  assert.throws(() => interpolate("oops {{ $json.n", s), /missing its closing/);
});

test("splitTemplate and containsExpression", () => {
  assert.deepEqual(splitTemplate("a{{ b }}c"), [{ literal: "a" }, { expr: "b" }, { literal: "c" }]);
  assert.equal(containsExpression("no braces"), false);
  assert.equal(containsExpression("x {{ 1 }}"), true);
  assert.equal(containsExpression("\\{{ 1 }}"), false);
});

test("syntax validation reports the path of a bad expression", () => {
  assert.deepEqual(validateExpressionSyntax({ a: "{{ 1 + }}" }).length, 1);
  assert.match(validateExpressionSyntax({ a: { b: "{{ 1 + }}" } })[0], /'a\.b'/);
  assert.deepEqual(validateExpressionSyntax({ a: "{{ $json.x }}", b: "plain" }), []);
  assert.match(validateExpressionSyntax(["{{ x = 1 }}"])[0], /Unexpected character|not allowed/);
});

test("referencedNodeNames finds static node references", () => {
  const names = referencedNodeNames({
    a: "{{ $('Fetch Orders').first().json.id }}",
    b: "{{ $node['Check Stock'].json.qty }}",
    c: "{{ $node.Lookup.json.x }}",
    d: "{{ $json.x }}",
  });
  assert.deepEqual([...names].sort(), ["Check Stock", "Fetch Orders", "Lookup"]);
});

test("the evaluator cannot reach prototypes, constructors or other globals", () => {
  assert.throws(() => ev("$json.__proto__", { a: 1 }), /not allowed/);
  assert.throws(() => ev("$json.constructor", { a: 1 }), /not allowed/);
  assert.throws(() => ev("'x'.constructor('return 1')()"), /not allowed/);
  assert.throws(() => ev("process.env"), /not defined/);
  assert.throws(() => ev("globalThis"), /not defined/);
  assert.throws(() => ev("require('fs')"), /not defined/);
  assert.throws(() => ev("new Function('return 1')()"), /not allowed/);
  assert.throws(() => ev("this"), /not allowed/);
  assert.throws(() => ev("({}).toString.call"), /Cannot read 'call'/);
  assert.throws(() => ev("Math.constructor"), /not allowed/);
});

test("assignment, statements and loops are syntax errors", () => {
  assert.throws(() => ev("x = 1"));
  assert.throws(() => ev("1; 2"));
  assert.throws(() => ev("function f() {}"));
  assert.throws(() => ev("while (true) {}"));
});

test("resource limits stop runaway expressions", () => {
  assert.throws(() => ev("'x'.repeat(100000000)"), /too large/);
  assert.throws(
    () => ev("[1,2,3,4,5,6,7,8,9,10].map(a => [1,2,3,4,5,6,7,8,9,10].map(b => [1,2,3,4,5,6,7,8,9,10].map(c => [1,2,3,4,5,6,7,8,9,10].map(d => [1,2,3,4,5,6,7,8,9,10].map(e => a+b+c+d+e)))))"),
    /too complex/
  );
  assert.throws(() => ev("'aaaa'.match(/(a+)+$/)"), /nested repetition/);
  assert.throws(() => ev("'a'.replace(/(x*)*/, '')"), /nested repetition/);
});

test("a function value cannot escape as a result", () => {
  assert.throws(() => ev("x => x"), /function/);
});

test("unknown methods and bad calls give readable errors", () => {
  assert.throws(() => ev("'x'.nope()"), /no method 'nope'/);
  assert.throws(() => ev("[1].map(5)"), /needs a function/);
  assert.throws(() => ev("$json.a()", { a: 1 }), /'a' is not a function/);
  assert.throws(() => ev("undefinedThing + 1"), /not defined/);
});
