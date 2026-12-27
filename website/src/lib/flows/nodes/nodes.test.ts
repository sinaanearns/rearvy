import assert from "node:assert/strict";
import test from "node:test";

import { buildDefinition, manual, runDefinition } from "../test-support";
import { parseCsv, runCryptoOperation, runDateOperation, runHtmlOperation, runMathOperation, runTextOperation, stripHtml } from "./data-convert";
import { evaluateCondition, evaluateConditions } from "./conditions";

const chain = (...nodes: Array<{ name: string; type: string; parameters: Record<string, unknown> }>) =>
  buildDefinition([manual("Start"), ...nodes], nodes.map((n, i) => ({ from: i === 0 ? "Start" : nodes[i - 1].name, to: n.name })));

async function run(nodes: Array<{ name: string; type: string; parameters: Record<string, unknown> }>, items: Array<Record<string, unknown>>) {
  const result = await runDefinition(chain(...nodes), { items: items.map((json) => ({ json })) });
  assert.equal(result.status, "success", result.error?.message);
  return result.resultItems.map((i) => i.json);
}

test("conditions compare numbers, text, lists and dates sensibly", () => {
  const c = (left: unknown, operator: string, right?: unknown, caseSensitive = false) =>
    evaluateCondition({ left, operator: operator as never, right, caseSensitive });
  assert.equal(c("10", "equals", 10), true);
  assert.equal(c("Hello", "equals", "hello"), true);
  assert.equal(c("Hello", "equals", "hello", true), false);
  assert.equal(c("a@b.com", "contains", "@b."), true);
  assert.equal(c(["x", "y"], "contains", "y"), true);
  assert.equal(c(5, "gt", "3"), true);
  assert.equal(c("2026-10-03", "after", "2026-10-02"), true);
  assert.equal(c("2026-10-03", "gt", "2026-10-02"), true);
  assert.equal(c(5, "between", [1, 10]), true);
  assert.equal(c("", "isEmpty"), true);
  assert.equal(c([], "isEmpty"), true);
  assert.equal(c(0, "isEmpty"), false);
  assert.equal(c(null, "exists"), false);
  assert.equal(c("yes", "isTrue"), true);
  assert.equal(c("b", "inList", "a, b, c"), true);
  assert.equal(c("order-123", "matches", "^order-\\d+$"), true);
  assert.equal(c("x", "notInList", ["a", "b"]), true);
  assert.equal(evaluateConditions([{ left: 1, operator: "equals", right: 2 }, { left: 2, operator: "equals", right: 2 }], "or"), true);
  assert.equal(evaluateConditions([{ left: 1, operator: "equals", right: 2 }, { left: 2, operator: "equals", right: 2 }], "and"), false);
  assert.throws(() => c("x", "matches", "(a+)+$"), /nested repetition/);
});

test("switch sends each item to its first matching rule, with a fallback", async () => {
  const def = buildDefinition(
    [
      manual("Start"),
      { name: "Split", type: "data.split_out", parameters: { field: "xs" } },
      { name: "Route", type: "core.switch", parameters: { rules: [
        { name: "small", conditions: [{ left: "{{ $json.n }}", operator: "lt", right: 10 }] },
        { name: "medium", conditions: [{ left: "{{ $json.n }}", operator: "lt", right: 100 }] },
      ] } },
      { name: "S", type: "core.noop", parameters: {} },
      { name: "M", type: "core.noop", parameters: {} },
      { name: "F", type: "core.noop", parameters: {} },
    ],
    [{ from: "Start", to: "Split" }, { from: "Split", to: "Route" }, { from: "Route", to: "S", output: "small" }, { from: "Route", to: "M", output: "medium" }, { from: "Route", to: "F", output: "fallback" }]
  );
  const result = await runDefinition(def, { items: [{ json: { xs: [{ n: 1 }, { n: 50 }, { n: 500 }, { n: 5 }] } }] });
  assert.deepEqual(result.checkpoint.outputs.S.main.map((i) => i.json.n), [1, 5]);
  assert.deepEqual(result.checkpoint.outputs.M.main.map((i) => i.json.n), [50]);
  assert.deepEqual(result.checkpoint.outputs.F.main.map((i) => i.json.n), [500]);
});

test("set, rename and remove edit fields, including dot paths and type casts", async () => {
  const out = await run(
    [
      { name: "Set", type: "data.set", parameters: { fields: [{ name: "customer.email", value: "{{ $json.mail }}" }, { name: "qty", value: "3", type: "number" }, { name: "paid", value: "yes", type: "boolean" }, { name: "tags", value: "a, b", type: "array" }] } },
      { name: "Rename", type: "data.rename", parameters: { renames: [{ from: "mail", to: "legacyMail" }] } },
      { name: "Drop", type: "data.remove", parameters: { mode: "remove", fields: ["legacyMail"] } },
    ],
    [{ mail: "a@b.com" }]
  );
  assert.deepEqual(out, [{ customer: { email: "a@b.com" }, qty: 3, paid: true, tags: ["a", "b"] }]);
  const kept = await run([{ name: "Keep", type: "data.remove", parameters: { mode: "keep", fields: ["a", "c.d"] } }], [{ a: 1, b: 2, c: { d: 3, e: 4 } }]);
  assert.deepEqual(kept, [{ a: 1, c: { d: 3 } }]);
});

test("sort, limit and dedupe", async () => {
  const items = [{ n: 3, t: "b" }, { n: 1, t: "a" }, { n: 2, t: "c" }, { n: 3, t: "b" }];
  const sorted = await run([{ name: "Sort", type: "data.sort", parameters: { by: [{ field: "n", order: "desc" }, { field: "t" }] } }], items);
  assert.deepEqual(sorted.map((i) => i.n), [3, 3, 2, 1]);
  const limited = await run([{ name: "Limit", type: "data.limit", parameters: { maxItems: 2, from: "last" } }], items);
  assert.deepEqual(limited.map((i) => i.n), [2, 3]);
  const unique = await run([{ name: "Dedupe", type: "data.dedupe", parameters: { mode: "within_run" } }], items);
  assert.equal(unique.length, 3);
  const byField = await run([{ name: "Dedupe", type: "data.dedupe", parameters: { mode: "within_run", fields: ["n"] } }], items);
  assert.deepEqual(byField.map((i) => i.n), [3, 1, 2]);
});

test("aggregate and split out are inverses", async () => {
  const agg = await run([{ name: "All", type: "data.aggregate", parameters: { outputField: "rows" } }], [{ a: 1 }, { a: 2 }]);
  assert.deepEqual(agg, [{ rows: [{ a: 1 }, { a: 2 }] }]);
  const emails = await run([{ name: "Emails", type: "data.aggregate", parameters: { fields: ["email"] } }], [{ email: "a@x.com" }, { email: "b@x.com" }]);
  assert.deepEqual(emails, [{ email: ["a@x.com", "b@x.com"] }]);
  const back = await run([{ name: "Split", type: "data.split_out", parameters: { field: "rows", includeOtherFields: true } }], [{ id: 9, rows: [{ a: 1 }, 5] }]);
  assert.deepEqual(back, [{ id: 9, a: 1 }, { id: 9, rows: 5 }]);
});

test("summarize groups and totals like a pivot table", async () => {
  const out = await run(
    [{ name: "Totals", type: "data.summarize", parameters: { groupBy: ["region"], aggregations: [{ op: "count", as: "orders" }, { field: "amount", op: "sum", as: "revenue" }, { field: "amount", op: "avg" }, { field: "sku", op: "unique", as: "skus" }] } }],
    [{ region: "EU", amount: 10, sku: "a" }, { region: "US", amount: 5, sku: "b" }, { region: "EU", amount: 20, sku: "a" }]
  );
  assert.deepEqual(out, [
    { region: "EU", orders: 2, revenue: 30, avg_amount: 15, skus: ["a"] },
    { region: "US", orders: 1, revenue: 5, avg_amount: 5, skus: ["b"] },
  ]);
  const whole = await run([{ name: "Total", type: "data.summarize", parameters: { aggregations: [{ op: "count" }, { field: "n", op: "max" }] } }], [{ n: 1 }, { n: 7 }]);
  assert.deepEqual(whole, [{ count: 2, max_n: 7 }]);
});

test("compare splits two lists into added, removed, changed and same", async () => {
  const def = buildDefinition(
    [
      manual("Start"),
      { name: "A", type: "data.split_out", parameters: { field: "a" } },
      { name: "B", type: "data.split_out", parameters: { field: "b" } },
      { name: "Diff", type: "data.compare", parameters: { key: "id" } },
    ],
    [{ from: "Start", to: "A" }, { from: "Start", to: "B" }, { from: "A", to: "Diff", input: 0 }, { from: "B", to: "Diff", input: 1 }]
  );
  const result = await runDefinition(def, { items: [{ json: {
    a: [{ id: 1, v: "x" }, { id: 2, v: "y" }, { id: 3, v: "z" }],
    b: [{ id: 2, v: "y" }, { id: 3, v: "CHANGED" }, { id: 4, v: "new" }],
  } }] });
  const out = result.checkpoint.outputs.Diff;
  assert.deepEqual(out.only_a.map((i) => i.json.id), [1]);
  assert.deepEqual(out.only_b.map((i) => i.json.id), [4]);
  assert.deepEqual(out.same.map((i) => i.json.id), [2]);
  assert.deepEqual(out.different[0].json.changedFields, ["v"]);
});

test("text operations", () => {
  assert.equal(runTextOperation("titlecase", "hello big world", {}), "Hello Big World");
  assert.equal(runTextOperation("replace", "a-b-c", { search: "-", replacement: "+" }), "a+b+c");
  assert.equal(runTextOperation("replace", "a-b-c", { search: "-", replacement: "+", all: false }), "a+b-c");
  assert.equal(runTextOperation("regex_replace", "abc123def45", { pattern: "\\d+", replacement: "#" }), "abc#def#");
  assert.equal(runTextOperation("regex_extract", "order #4821 shipped", { pattern: "#(\\d+)", group: 1 }), "4821");
  assert.deepEqual(runTextOperation("regex_extract", "a1 b22 c333", { pattern: "\\d+", all: true }), ["1", "22", "333"]);
  assert.deepEqual(runTextOperation("split", "a, b ,c", { separator: "," }), ["a", " b ", "c"]);
  assert.equal(runTextOperation("join", ["a", "b"], { separator: " | " }), "a | b");
  assert.equal(runTextOperation("truncate", "abcdefghij", { length: 6 }), "abcde…");
  assert.equal(runTextOperation("slugify", "Héllo, Wörld! 2026", {}), "hello-world-2026");
  assert.equal(runTextOperation("strip_html", "<p>Hi <b>there</b></p><script>x()</script>", {}), "Hi there");
  assert.deepEqual(runTextOperation("extract_emails", "mail a@x.com or b@y.org, a@x.com", {}), ["a@x.com", "b@y.org"]);
  assert.equal(runTextOperation("word_count", "one two  three", {}), 3);
  assert.throws(() => runTextOperation("regex_replace", "aaa", { pattern: "(a*)*", replacement: "" }), /nested repetition/);
});

test("math operations", () => {
  assert.equal(runMathOperation("add", "5", { operand: 2 }), 7);
  assert.equal(runMathOperation("multiply", 1_000, { operand: 0.2 }), 200);
  assert.equal(runMathOperation("round", 2.456, { decimals: 2 }), 2.46);
  assert.equal(runMathOperation("percent", 25, { operand: 200 }), 12.5);
  assert.equal(runMathOperation("percent_change", 120, { operand: 100 }), 20);
  assert.equal(runMathOperation("clamp", 15, { operand: 0, operand2: 10 }), 10);
  assert.equal(runMathOperation("add", "1,250.5", { operand: 0 }), 1250.5);
  assert.throws(() => runMathOperation("divide", 1, { operand: 0 }), /divide by zero/);
  assert.throws(() => runMathOperation("add", "abc", { operand: 1 }), /must be a number/);
});

test("date operations work in the chosen timezone", () => {
  const tz = "America/New_York";
  assert.equal(runDateOperation("add", { value: "2026-10-02T12:00:00Z", amount: 3, unit: "day" }, "UTC"), "2026-10-05T12:00:00.000Z");
  assert.equal(runDateOperation("format", { value: "2026-10-02T12:00:00Z", format: "EEE d MMM, h:mm a", timezone: tz }, "UTC"), "Fri 2 Oct, 8:00 AM");
  assert.equal(runDateOperation("start_of", { value: "2026-10-02T03:30:00Z", unit: "day" }, tz), "2026-10-01T00:00:00.000-04:00");
  assert.equal(runDateOperation("diff", { value: "2026-10-05", other: "2026-10-02", unit: "day" }, "UTC"), 3);
  assert.equal(runDateOperation("extract", { value: "2026-10-02T12:00:00Z", part: "weekdayName" }, "UTC"), "Friday");
  assert.equal(runDateOperation("extract", { value: "2026-10-02T12:00:00Z", part: "dayOfYear" }, "UTC"), 275);
  assert.equal(runDateOperation("to_timezone", { value: "2026-01-01T12:00:00Z", timezone: "Asia/Tokyo" }, "UTC"), "2026-01-01T21:00:00.000+09:00");
  assert.throws(() => runDateOperation("add", { value: "not a date", amount: 1, unit: "day" }, "UTC"), /not a recognizable date/);
});

test("crypto and encoding", () => {
  assert.equal(runCryptoOperation("hash", { value: "abc", algorithm: "sha256" }), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  // Published HMAC-SHA256 test vector.
  assert.equal(
    runCryptoOperation("hmac", { value: "The quick brown fox jumps over the lazy dog", key: "key", algorithm: "sha256" }),
    "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8"
  );
  assert.match(String(runCryptoOperation("uuid", {})), /^[0-9a-f-]{36}$/);
  assert.equal(String(runCryptoOperation("random_string", { length: 12 })).length, 12);
  assert.equal(runCryptoOperation("base64_encode", { value: "héllo" }), "aMOpbGxv");
  assert.equal(runCryptoOperation("base64_decode", { value: "aMOpbGxv" }), "héllo");
  assert.equal(runCryptoOperation("url_encode", { value: "a b&c" }), "a%20b%26c");
  assert.throws(() => runCryptoOperation("hmac", { value: "x", key: "" }), /needs a key/);
});

test("csv parses quotes and newlines, and generates safe output", async () => {
  assert.deepEqual(parseCsv('name,note\n"Smith, J","said ""hi"""\r\nLee,\n'), [["name", "note"], ["Smith, J", 'said "hi"'], ["Lee", ""]]);
  const parsed = await run([{ name: "Parse", type: "data.csv", parameters: { operation: "parse", field: "csv" } }], [{ csv: "a,b\n1,2\n3,4" }]);
  assert.deepEqual(parsed, [{ a: "1", b: "2" }, { a: "3", b: "4" }]);
  const out = await run([{ name: "Gen", type: "data.csv", parameters: { operation: "generate" } }], [{ n: "=SUM(A1)", m: "x,y" }, { n: 5, m: "z" }]);
  assert.equal(out[0].csv, `n,m\n'=SUM(A1),"x,y"\n5,z`);
});

test("html helpers extract text, links, headings, meta and markdown", () => {
  const html = `<html><head><title>My &amp; Page</title><meta name="description" content="A page"></head><body><h1>Hello</h1><p>Some <a href="/a">link A</a> and <a href="https://x.com/b">B</a><a href="javascript:alert(1)">bad</a></p><script>evil()</script></body></html>`;
  assert.equal(runHtmlOperation("extract_title", html, null), "My & Page");
  assert.deepEqual(runHtmlOperation("extract_links", html, "https://site.com"), [{ text: "link A", href: "https://site.com/a" }, { text: "B", href: "https://x.com/b" }]);
  assert.deepEqual(runHtmlOperation("extract_headings", html, null), [{ level: 1, text: "Hello" }]);
  assert.deepEqual(runHtmlOperation("extract_meta", html, null), { description: "A page" });
  assert.match(String(runHtmlOperation("to_markdown", html, null)), /# Hello[\s\S]*\[link A\]\(\/a\)/);
  assert.equal(stripHtml("<div>a</div><div>b</div>"), "a\nb");
});

test("json node parses and stringifies a field", async () => {
  const parsed = await run([{ name: "Parse", type: "data.json", parameters: { operation: "parse", field: "body", target: "data" } }], [{ body: '{"a":[1,2]}' }]);
  assert.deepEqual(parsed[0].data, { a: [1, 2] });
  const result = await runDefinition(chain({ name: "Parse", type: "data.json", parameters: { operation: "parse", field: "body" } }), { items: [{ json: { body: "not json" } }] });
  assert.equal(result.status, "failed");
  assert.match(result.error?.message ?? "", /valid JSON/);
});

test("chunk groups items into batches", async () => {
  const out = await run([{ name: "Batches", type: "data.chunk", parameters: { size: 2 } }], [{ i: 1 }, { i: 2 }, { i: 3 }]);
  assert.deepEqual(out, [{ batch: 1, items: [{ i: 1 }, { i: 2 }] }, { batch: 2, items: [{ i: 3 }] }]);
});

test("the tool node can split a result list into items and merge input", async () => {
  const def = buildDefinition(
    [manual("Start", { q: "shoes" }), { name: "Search", type: "app.tool", parameters: { tool: "searchWeb", arguments: { query: "{{ $json.q }}" }, resultPath: "results", splitResult: true } }],
    [{ from: "Start", to: "Search" }],
    { classifyTool: (n) => (n === "searchWeb" ? "read" : null) }
  );
  const result = await runDefinition(def, { fake: { tools: { searchWeb: { risk: "read", result: (a: Record<string, unknown>) => ({ results: [{ title: `${a.query} 1` }, { title: `${a.query} 2` }] }) } } } });
  assert.deepEqual(result.resultItems.map((i) => i.json.title), ["shoes 1", "shoes 2"]);
});

test("a tool that reports its own failure fails the node", async () => {
  const def = buildDefinition(
    [manual("Start"), { name: "Get", type: "app.tool", parameters: { tool: "getRevenue", arguments: {} } }],
    [{ from: "Start", to: "Get" }],
    { classifyTool: (n) => (n === "getRevenue" ? "read" : null) }
  );
  const result = await runDefinition(def, { fake: { tools: { getRevenue: { risk: "read", result: { error: "No store connected" } } } } });
  assert.equal(result.status, "failed");
  assert.match(result.error?.message ?? "", /getRevenue failed: No store connected/);
});

test("a publishing tool refuses to run unguarded even if validation was bypassed", async () => {
  const def = buildDefinition(
    [manual("Start"), { name: "Get", type: "app.tool", parameters: { tool: "readThing", arguments: {} } }],
    [{ from: "Start", to: "Get" }],
    { classifyTool: (n) => (n === "readThing" ? "read" : null) }
  );
  // Classification drifts later: the live registry now says this tool publishes.
  const result = await runDefinition(def, { fake: { tools: { readThing: { risk: "publish" } } } });
  assert.equal(result.status, "failed");
  assert.match(result.error?.message ?? "", /only run behind an approval/);
});

test("the tool node enforces its per-run item cap", async () => {
  const def = buildDefinition(
    [manual("Start"), { name: "Get", type: "app.tool", parameters: { tool: "getRevenue", arguments: {}, maxItems: 2 } }],
    [{ from: "Start", to: "Get" }],
    { classifyTool: () => "read" }
  );
  const result = await runDefinition(def, { items: [{ json: {} }, { json: {} }, { json: {} }], fake: { tools: { getRevenue: { risk: "read" } } } });
  assert.equal(result.status, "failed");
  assert.match(result.error?.message ?? "", /at most 2 items/);
});

test("notify posts once per run with a stable dedupe key and respects mode each", async () => {
  const def = buildDefinition(
    [manual("Start"), { name: "Tell", type: "app.notify", parameters: { title: "Hi", message: "n={{ $json.n }}", mode: "each", maxMessages: 2 } }],
    [{ from: "Start", to: "Tell" }]
  );
  const result = await runDefinition(def, { items: [{ json: { n: 1 } }, { json: { n: 2 } }, { json: { n: 3 } }] });
  assert.deepEqual(result.fake.calls.notifications.map((n) => n.message), ["n=1", "n=2"]);
  assert.deepEqual(result.fake.calls.notifications.map((n) => n.dedupeKey), ["run_1:Tell:0", "run_1:Tell:1"]);
});

test("a stored table can be counted, updated and deleted", async () => {
  const items = [{ json: { email: "a@x.com" } }, { json: { email: "b@x.com" } }];
  const def = buildDefinition(
    [
      manual("Start"),
      { name: "Add", type: "storage.table", parameters: { table: "contacts", operation: "upsert", key: "{{ $json.email }}", data: { status: "new" } } },
      { name: "Flag", type: "storage.table", parameters: { table: "contacts", operation: "update", filter: { status: "new" }, data: { status: "seen" } } },
      { name: "Count", type: "storage.table", parameters: { table: "contacts", operation: "count", filter: { status: "seen" } }, settings: { executeOnce: true } },
    ],
    [{ from: "Start", to: "Add" }, { from: "Add", to: "Flag" }, { from: "Flag", to: "Count" }]
  );
  const result = await runDefinition(def, { items });
  assert.equal(result.status, "success", result.error?.message);
  assert.equal(result.resultItems[0].json.count, 2);
});

test("an invalid table name is rejected at save time", () => {
  assert.throws(
    () => buildDefinition([manual("Start"), { name: "T", type: "storage.table", parameters: { table: "Bad Name", operation: "count" } }], [{ from: "Start", to: "T" }]),
    /table must be lowercase/
  );
});

test("a described (test-run) request never shows a secret, wherever it appears", async () => {
  const def = buildDefinition(
    [
      manual("Start"),
      { name: "Post", type: "app.http", parameters: { method: "POST", url: "https://api.example.com/x?k={{ $secrets.KEY }}", query: { token_like: "{{ $secrets.KEY }}" }, bodyType: "json", body: { auth: "{{ $secrets.KEY }}" } } },
    ],
    [{ from: "Start", to: "Post" }]
  );
  const result = await runDefinition(def, { dryRun: true, fake: { secrets: { KEY: "super-secret-key-99" } } });
  assert.equal(result.status, "success", result.error?.message);
  assert.ok(!JSON.stringify(result.checkpoint).includes("super-secret-key-99"));
  assert.equal(result.fake.calls.http.length, 0);
});
