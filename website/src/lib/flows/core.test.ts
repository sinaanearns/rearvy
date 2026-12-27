import assert from "node:assert/strict";
import test from "node:test";

import { z } from "zod";
import { tool } from "ai";

import { FlowDate, isValidTimeZone, normalizeUnit } from "./datetime";
import { digestJson, packJson, redactSecrets, sizeOf, stableStringify, toJsonValue, unpackJson } from "./json";
import { p, validateParams, describeParams } from "./params";
import { minimumIntervalMinutes, nextScheduleRun, scheduleToCron, validateScheduleParams, describeSchedule } from "./schedule";
import { createToolGateway } from "./tool-gateway";
import { classifyConnectorTool, classifyNativeTool, DENIED_TOOLS } from "./policy";

// ---------------------------------------------------------------- datetime

test("month arithmetic clamps to the end of shorter months", () => {
  const jan31 = FlowDate.from("2026-01-31T12:00:00Z")!;
  assert.equal(jan31.plus({ months: 1 }).toISO(), "2026-02-28T12:00:00.000Z");
  assert.equal(FlowDate.from("2024-01-31T00:00:00Z")!.plus({ months: 1 }).toDate(), "2024-02-29");
  assert.equal(jan31.plus({ years: 1 }).toDate(), "2027-01-31");
  assert.equal(jan31.minus({ months: 2 }).toDate(), "2025-11-30");
});

test("start and end of a unit are zone-aware, including weeks and quarters", () => {
  const d = FlowDate.from("2026-08-19T15:45:30.123Z", "Asia/Tokyo")!; // already 2026-08-20 00:45 in Tokyo
  assert.equal(d.startOf("day").toISO(), "2026-08-20T00:00:00.000+09:00");
  assert.equal(d.startOf("month").toDate(), "2026-08-01");
  assert.equal(d.endOf("month").toISO(), "2026-08-31T23:59:59.999+09:00");
  assert.equal(d.startOf("quarter").toDate(), "2026-07-01");
  assert.equal(d.startOf("year").toDate(), "2026-01-01");
  assert.equal(d.startOf("week").toDate(), "2026-08-17", "weeks start on Monday");
  assert.equal(d.startOf("hour").format("HH:mm:ss.SSS"), "00:00:00.000");
});

test("a daylight-saving gap and overlap resolve to a real instant", () => {
  const zone = "America/New_York";
  const gap = FlowDate.from("2026-03-08 02:30", zone)!; // 02:30 does not exist
  assert.ok(Number.isFinite(gap.ms));
  assert.equal(gap.toZone("UTC").toISO().slice(0, 10), "2026-03-08");
  const before = FlowDate.from("2026-11-01T00:30:00-04:00", zone)!;
  assert.equal(before.plus({ hours: 2 }).format("HH:mm ZZ"), "01:30 -05:00", "hours are elapsed time, so the repeated hour is crossed");
  assert.equal(before.plus({ days: 1 }).format("yyyy-MM-dd HH:mm"), "2026-11-02 00:30", "days keep the wall clock");
});

test("parsing accepts ISO text, epoch seconds and milliseconds, and rejects junk", () => {
  assert.equal(FlowDate.from("1700000000")!.toISO(), "2023-11-14T22:13:20.000Z");
  assert.equal(FlowDate.from("1700000000000")!.toISO(), "2023-11-14T22:13:20.000Z");
  assert.equal(FlowDate.from(1700000000000)!.toSeconds(), 1700000000);
  assert.equal(FlowDate.from("2026-10-02")!.toISO(), "2026-10-02T00:00:00.000Z");
  assert.equal(FlowDate.from("2026-10-02T10:00:00+02:00")!.toISO(), "2026-10-02T08:00:00.000Z");
  for (const junk of ["", "nope", {}, null, undefined, [], NaN]) assert.equal(FlowDate.from(junk), null);
  assert.equal(isValidTimeZone("Europe/London"), true);
  assert.equal(isValidTimeZone("Mars/Base"), false);
  assert.equal(new FlowDate(0, "Not/AZone").zone, "UTC", "an unknown zone falls back to UTC");
});

test("diff counts whole calendar months and fractional fixed units", () => {
  const a = FlowDate.from("2026-03-31T00:00:00Z")!;
  const b = FlowDate.from("2026-01-31T00:00:00Z")!;
  assert.equal(a.diff(b, "month"), 2);
  assert.equal(FlowDate.from("2026-03-30T00:00:00Z")!.diff(b, "month"), 1, "a month is not complete until the day arrives");
  assert.equal(a.diff(b, "year"), 0);
  assert.equal(FlowDate.from("2026-01-01T12:00:00Z")!.diff(FlowDate.from("2026-01-01T00:00:00Z")!, "day"), 0.5);
  assert.equal(b.diff(a, "day") < 0, true);
});

test("format escapes literal text and normalizeUnit accepts friendly names", () => {
  const d = FlowDate.from("2026-10-02T09:05:07.089Z")!;
  assert.equal(d.format("yyyy 'at' HH:mm:ss.SSS a"), "2026 at 09:05:07.089 AM");
  assert.equal(d.format("h:mm a d MMM yy"), "9:05 AM 2 Oct 26");
  assert.equal(normalizeUnit("Days"), "day");
  assert.equal(normalizeUnit("mins"), "minute");
  assert.equal(normalizeUnit("fortnight"), null);
  assert.equal(normalizeUnit("min"), "minute");
  assert.equal(normalizeUnit(5), null);
});

// ------------------------------------------------------------------ params

test("static validation accepts expressions anywhere; runtime validation coerces and checks", () => {
  const specs = [
    p.num("n", "a number", { min: 1, max: 10, required: true }),
    p.bool("flag", "a flag", { default: false }),
    p.oneOf("mode", ["fast", "slow"], "mode", { default: "fast" }),
    p.list("tags", "tags", p.str("tag", "a tag"), { max: 2 }),
    p.obj("opts", "options", [p.str("a", "a", { required: true })]),
  ];
  assert.deepEqual(validateParams(specs, { n: "{{ $json.n }}", flag: "{{ x }}", mode: "{{ y }}", tags: "{{ z }}" }, { runtime: false }).issues, ["'opts' is required."].slice(1));
  const runtime = validateParams(specs, { n: "5", flag: "yes", mode: "SLOW", tags: '["a","b"]', opts: { a: 1 } }, { runtime: true });
  assert.deepEqual(runtime.issues, []);
  assert.deepEqual(runtime.value, { n: 5, flag: true, mode: "slow", tags: ["a", "b"], opts: { a: "1" } });
  const bad = validateParams(specs, { n: 99, mode: "warp", tags: ["a", "b", "c"], opts: {}, extra: 1 }, { runtime: true });
  assert.ok(bad.issues.some((i) => /'n' must be at most 10/.test(i)));
  assert.ok(bad.issues.some((i) => /'mode' must be one of fast, slow/.test(i)));
  assert.ok(bad.issues.some((i) => /'tags' can have at most 2/.test(i)));
  assert.ok(bad.issues.some((i) => /'opts\.a' is required/.test(i)));
  assert.ok(bad.issues.some((i) => /unknown parameter 'extra'/.test(i)));
  assert.deepEqual(validateParams(specs, "nope", { runtime: false }).issues, ["parameters must be an object."]);
});

test("dangerous keys are dropped from free-form objects and a spec describes itself", () => {
  const specs = [p.obj("headers", "free-form")];
  const result = validateParams(specs, JSON.parse('{"headers":{"ok":1,"__proto__":{"x":1},"constructor":2}}'), { runtime: true });
  assert.deepEqual(Object.keys(result.value.headers as object), ["ok"]);
  const docs = describeParams([p.num("n", "a number", { required: true, default: 3 }), p.oneOf("m", ["a", "b"], "mode")]);
  assert.deepEqual(docs[0], { name: "n", type: "number", required: false, default: 3, description: "a number" });
  assert.deepEqual(docs[1].options, ["a", "b"]);
});

// -------------------------------------------------------------------- json

test("JSON helpers strip dangerous keys, bound size, and digest order-independently", () => {
  const dirty = JSON.parse('{"a":1,"__proto__":{"polluted":true},"nested":{"constructor":1,"b":[1,{"prototype":2,"c":3}]}}');
  assert.deepEqual(toJsonValue(dirty), { a: 1, nested: { b: [1, { c: 3 }] } });
  assert.equal(toJsonValue({ f: () => 1, u: undefined, n: NaN, d: new Date("2026-01-01T00:00:00Z"), big: BigInt(5) }) !== null, true);
  assert.deepEqual(toJsonValue({ n: NaN, u: undefined, d: new Date("2026-01-01T00:00:00Z"), big: BigInt(5) }), { n: null, u: null, d: "2026-01-01T00:00:00.000Z", big: "5" });
  assert.throws(() => packJson({ text: "x".repeat(2000) }, 100, "Thing"), /Thing is larger than/);
  assert.equal(unpackJson("{not json", "fallback"), "fallback");
  assert.deepEqual(unpackJson('{"a":1}', null), { a: 1 });
  assert.equal(digestJson({ a: 1, b: 2 }), digestJson({ b: 2, a: 1 }));
  assert.notEqual(digestJson({ a: 1 }), digestJson({ a: 2 }));
  assert.equal(stableStringify({ b: [2, 1], a: { d: 1, c: 2 } }), '{"a":{"c":2,"d":1},"b":[2,1]}');
  assert.ok(sizeOf({ a: "é" }) > JSON.stringify({ a: "é" }).length - 1);
  let deep: unknown = 1;
  for (let i = 0; i < 60; i += 1) deep = { deep };
  assert.throws(() => toJsonValue(deep), /nested too deeply/);
});

test("redaction hides credentials by key but leaves ordinary data readable", () => {
  const redacted = redactSecrets({
    password: "p", Authorization: "Bearer x", api_key: "k", "x-api-key": "k", client_secret: "s", session_token: "t",
    sessions: 120, author: "Ada", tokens: 5, keyword: "shoes",
    nested: { token: "t", authors: ["a"] },
    long: "y".repeat(3000),
  }) as Record<string, unknown>;
  for (const key of ["password", "Authorization", "api_key", "x-api-key", "client_secret", "session_token"]) assert.equal(redacted[key], "[redacted]", key);
  assert.equal(redacted.sessions, 120);
  assert.equal(redacted.author, "Ada");
  assert.equal(redacted.tokens, 5);
  assert.equal(redacted.keyword, "shoes");
  assert.deepEqual(redacted.nested, { token: "[redacted]", authors: ["a"] });
  assert.ok(String(redacted.long).length <= 2001);
});

// ---------------------------------------------------------------- schedule

test("friendly schedules become cron expressions and fire at the next valid time", () => {
  assert.equal(scheduleToCron({ mode: "daily", time: "09:30" }), "30 9 * * *");
  assert.equal(scheduleToCron({ mode: "weekly", time: "08:00", days: ["Fri", "mon", "MON"] }), "0 8 * * 1,5");
  assert.equal(scheduleToCron({ mode: "monthly", time: "07:15", dayOfMonth: 15 }), "15 7 15 * *");
  assert.equal(scheduleToCron({ mode: "hourly", minute: 20 }), "20 * * * *");
  assert.equal(scheduleToCron({ mode: "interval", everyMinutes: 5 }), null);
  const from = new Date("2026-10-02T10:00:00Z");
  assert.equal(nextScheduleRun({ mode: "daily", time: "09:30" }, "UTC", from), "2026-10-03T09:30:00.000Z");
  assert.equal(nextScheduleRun({ mode: "daily", time: "09:30" }, "America/New_York", from), "2026-10-02T13:30:00.000Z");
  assert.equal(nextScheduleRun({ mode: "interval", everyMinutes: 45 }, "UTC", from), "2026-10-02T10:45:00.000Z");
  assert.equal(nextScheduleRun({ mode: "weekly", days: ["mon"], time: "06:00" }, "UTC", from), "2026-10-05T06:00:00.000Z");
  assert.equal(nextScheduleRun({ mode: "cron", cron: "*/20 * * * *" }, "UTC", from), "2026-10-02T10:20:00.000Z");
});

test("the shortest gap between runs is measured for plan limits", () => {
  assert.equal(minimumIntervalMinutes({ mode: "interval", everyMinutes: 7 }, "UTC"), 7);
  assert.equal(minimumIntervalMinutes({ mode: "cron", cron: "*/10 * * * *" }, "UTC"), 10);
  assert.equal(minimumIntervalMinutes({ mode: "cron", cron: "0,5 * * * *" }, "UTC"), 5);
  assert.equal(minimumIntervalMinutes({ mode: "hourly", minute: 3 }, "UTC"), 60);
  assert.equal(minimumIntervalMinutes({ mode: "daily", time: "09:00" }, "UTC"), 1440);
  assert.equal(minimumIntervalMinutes({ mode: "weekly", days: ["mon", "tue"], time: "09:00" }, "UTC"), 1440);
});

test("schedule settings are validated and described", () => {
  assert.deepEqual(validateScheduleParams({ mode: "interval", everyMinutes: 30 }), []);
  assert.match(validateScheduleParams({ mode: "weekly", time: "25:00", days: ["funday"] }).join(" "), /weekly needs 'time'.*weekly needs 'days'/);
  assert.match(validateScheduleParams({ mode: "monthly", time: "09:00", dayOfMonth: 40 }).join(" "), /'dayOfMonth' between 1 and 31/);
  assert.match(validateScheduleParams({ mode: "hourly", minute: 75 }).join(" "), /between 0 and 59/);
  assert.match(validateScheduleParams({ mode: "yearly" }).join(" "), /mode must be one of/);
  assert.equal(describeSchedule({ mode: "weekly", days: ["mon", "fri"], time: "09:00" }, "Europe/London"), "every mon, fri at 09:00 (Europe/London)");
  assert.equal(describeSchedule({ mode: "interval", everyMinutes: 1 }, "UTC"), "every 1 minute");
});

// ------------------------------------------------------------ tool gateway

const registry = {
  getRevenue: tool({ description: "Read revenue", inputSchema: z.object({ periodStart: z.string() }), execute: async (i: { periodStart: string }) => ({ total: 5, from: i.periodStart }) }),
  sendSlackMessage: tool({ description: "Post to Slack", inputSchema: z.object({ channel: z.string(), text: z.string() }), execute: async () => ({ ok: true }) }),
  runTerminalCommand: tool({ description: "Run a command", inputSchema: z.object({ cmd: z.string() }), execute: async () => "ran" }),
  askUser: tool({ description: "Ask", inputSchema: z.object({}), execute: async () => "answer" }),
  saveAutomation: tool({ description: "Recursive", inputSchema: z.object({}), execute: async () => "nope" }),
  ext_shop_read: tool({ description: "Connector read", inputSchema: z.object({}), execute: async () => ({ items: [1] }) }),
  ext_shop_write: tool({ description: "Connector write", needsApproval: true, inputSchema: z.object({}), execute: async () => ({ done: true }) }),
  mcp_server_tool: tool({ description: "MCP tool", inputSchema: z.object({}), execute: async () => 1 }),
  streaming: tool({ description: "Streams", inputSchema: z.object({}), execute: async function* () { yield { step: 1 }; yield { step: 2, secretish: undefined, when: new Date("2026-01-01T00:00:00Z") }; } }),
  notATool: { description: "no execute" },
} as Record<string, unknown>;

const gateway = () => createToolGateway({} as never, "u1", { registry: async () => registry });

test("only classified, non-denied tools are offered to automations", async () => {
  const names = (await gateway().list()).map((t) => `${t.name}:${t.risk}`).sort();
  assert.deepEqual(names, ["ext_shop_read:read", "ext_shop_write:publish", "getRevenue:read", "sendSlackMessage:publish"]);
  assert.equal(await gateway().describe("runTerminalCommand"), null);
  assert.equal(await gateway().describe("askUser"), null);
  assert.equal(await gateway().describe("saveAutomation"), null, "automations cannot edit or launch automations");
  assert.equal(await gateway().describe("mcp_server_tool"), null);
  assert.equal(await gateway().describe("notATool"), null);
  assert.equal(await gateway().describe("doesNotExist"), null);
  assert.equal((await gateway().describe("getRevenue"))?.description, "Read revenue");
});

test("invoking validates arguments against the tool's own schema and returns plain JSON", async () => {
  const g = gateway();
  const signal = new AbortController().signal;
  assert.deepEqual(await g.invoke("getRevenue", { periodStart: "2026-01-01" }, { signal }), { total: 5, from: "2026-01-01" });
  await assert.rejects(g.invoke("getRevenue", { periodStart: 5 }, { signal }), /Invalid arguments for getRevenue/);
  await assert.rejects(g.invoke("runTerminalCommand", { cmd: "ls" }, { signal }), /not available to automations/);
  await assert.rejects(g.invoke("nope", {}, { signal }), /not available to automations/);
});

test("the policy tables agree with the deny list and connector declarations", () => {
  for (const name of DENIED_TOOLS) assert.equal(classifyNativeTool(name), "blocked", name);
  assert.equal(classifyNativeTool("getRevenue"), "read");
  assert.equal(classifyNativeTool("prepareGmailMessage"), "draft");
  assert.equal(classifyNativeTool("createCalendarEvent"), "write");
  assert.equal(classifyNativeTool("sendGmailMessage"), "publish");
  assert.equal(classifyNativeTool("sendSlackMessage"), "publish");
  assert.equal(classifyNativeTool("someRandomTool"), null);
  assert.equal(classifyConnectorTool("ext_x_read", false), "read");
  assert.equal(classifyConnectorTool("ext_x_write", true), "publish");
  assert.equal(classifyConnectorTool("ext_x_dynamic", () => true), "publish");
  assert.equal(classifyConnectorTool("getRevenue", false), null);
});
