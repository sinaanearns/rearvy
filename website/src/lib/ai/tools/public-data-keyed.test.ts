import assert from "node:assert/strict";
import test from "node:test";
import type { ToolContext } from "../types";
import {
  getKeyedDataTools,
  summarizeEtherscanTransactions,
  summarizeShodanHost,
  summarizeVirusTotal,
  virusTotalUrlId,
  weiToEther,
} from "./public-data-keyed.ts";

const CTX = {} as ToolContext;
const OPTIONS = { toolCallId: "t", messages: [] };
const KEYS = ["VIRUSTOTAL_API_KEY", "SHODAN_API_KEY", "ETHERSCAN_API_KEY"] as const;

function withEnv(context: test.TestContext, values: Partial<Record<(typeof KEYS)[number], string>>) {
  const previous = Object.fromEntries(KEYS.map(key => [key, process.env[key]]));
  for (const key of KEYS) delete process.env[key];
  Object.assign(process.env, values);
  context.after(() => {
    for (const key of KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
}

test("a tool exists only when its key is set", context => {
  withEnv(context, {});
  assert.deepEqual(Object.keys(getKeyedDataTools(CTX)), []);
  withEnv(context, { SHODAN_API_KEY: "k1" });
  assert.deepEqual(Object.keys(getKeyedDataTools(CTX)), ["lookupShodanHost"]);
  withEnv(context, { VIRUSTOTAL_API_KEY: "k1", SHODAN_API_KEY: "k2", ETHERSCAN_API_KEY: "k3" });
  assert.deepEqual(Object.keys(getKeyedDataTools(CTX)).sort(), ["checkReputation", "lookupEvmAddress", "lookupShodanHost"]);
  withEnv(context, { VIRUSTOTAL_API_KEY: "   " });
  assert.deepEqual(Object.keys(getKeyedDataTools(CTX)), []);
});

test("an API key never appears in an error message", async context => {
  withEnv(context, { SHODAN_API_KEY: "super-secret-key-123" });
  const originalFetch = globalThis.fetch;
  context.after(() => { globalThis.fetch = originalFetch; });
  const seen: string[] = [];
  for (const status of [401, 429, 500]) {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return new Response("{}", { status });
    }) as typeof fetch;
    await assert.rejects(
      () => getKeyedDataTools(CTX).lookupShodanHost!.execute!({ ip: "8.8.8.8" }, OPTIONS) as Promise<unknown>,
      (error: Error) => {
        assert.ok(!error.message.includes("super-secret-key-123"), error.message);
        return true;
      }
    );
  }
  assert.ok(seen.every(url => url.startsWith("https://api.shodan.io/")), "only the fixed host is called");
});

test("private addresses and bad input are refused before any request", async context => {
  withEnv(context, { SHODAN_API_KEY: "k", VIRUSTOTAL_API_KEY: "k" });
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => { calls += 1; return new Response("{}"); }) as typeof fetch;
  context.after(() => { globalThis.fetch = originalFetch; });
  const tools = getKeyedDataTools(CTX);
  await assert.rejects(() => tools.lookupShodanHost!.execute!({ ip: "192.168.1.1" }, OPTIONS) as Promise<unknown>);
  await assert.rejects(() => tools.checkReputation!.execute!({ indicator: "localhost" }, OPTIONS) as Promise<unknown>);
  assert.equal(calls, 0);
});

test("checkReputation routes each indicator type to the right read-only report", async context => {
  withEnv(context, { VIRUSTOTAL_API_KEY: "k" });
  const originalFetch = globalThis.fetch;
  const urls: string[] = [];
  const methods: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    urls.push(String(input));
    methods.push(init?.method ?? "GET");
    return new Response(JSON.stringify({ data: { attributes: { last_analysis_stats: { harmless: 60, malicious: 0, suspicious: 0, undetected: 10 } } } }));
  }) as typeof fetch;
  context.after(() => { globalThis.fetch = originalFetch; });
  const tool = getKeyedDataTools(CTX).checkReputation!;
  const hash = "a".repeat(64);
  await tool.execute!({ indicator: hash }, OPTIONS);
  await tool.execute!({ indicator: "8.8.8.8" }, OPTIONS);
  await tool.execute!({ indicator: "https://example.com/a?b=1" }, OPTIONS);
  await tool.execute!({ indicator: "https://www.Example.com" }, OPTIONS);
  await tool.execute!({ indicator: "example.com" }, OPTIONS);
  assert.deepEqual(urls.map(u => u.replace("https://www.virustotal.com/api/v3/", "").replace(/urls\/.+/, "urls/<id>")), [
    `files/${hash}`, "ip_addresses/8.8.8.8", "urls/<id>", "urls/<id>", "domains/example.com",
  ]);
  assert.ok(methods.every(method => method === "GET"), "never submits anything for scanning");
});

test("VirusTotal summary gives a verdict and caveat", () => {
  const flagged = summarizeVirusTotal({ data: { attributes: { last_analysis_stats: { malicious: 4, suspicious: 1, harmless: 60, undetected: 8 }, reputation: -12, last_analysis_date: 1_790_000_000, as_owner: "ACME" } } }, "ip", "1.2.3.4");
  assert.equal(flagged.verdict, "flagged malicious");
  assert.equal(flagged.enginesChecked, 73);
  assert.equal(flagged.owner, "ACME");
  assert.match(flagged.note, /not proof of safety/);
  assert.equal(summarizeVirusTotal({ data: { attributes: {} } }, "url", "x").verdict, "not analysed yet");
  assert.equal(summarizeVirusTotal({ data: { attributes: { last_analysis_stats: { harmless: 5 } } } }, "url", "x").verdict, "no engine flagged it");
});

test("VirusTotal url ids are unpadded base64url", () => {
  assert.equal(virusTotalUrlId("http://www.example.com/"), "aHR0cDovL3d3dy5leGFtcGxlLmNvbS8");
  assert.ok(!/[+/=]/.test(virusTotalUrlId("https://a.example/?q=>>>???")));
});

test("Shodan host summary handles both vulns shapes and caps services", () => {
  const host = summarizeShodanHost({
    ip_str: "1.2.3.4", org: "ACME", ports: [22, 443], vulns: { "CVE-2024-1": {}, "CVE-2024-2": {} },
    data: Array.from({ length: 20 }, (_, index) => ({ port: index, transport: "tcp", product: "nginx", version: "1.2" })),
  });
  assert.deepEqual(host.knownVulnerabilities, ["CVE-2024-1", "CVE-2024-2"]);
  assert.equal(host.services.length, 15);
  assert.deepEqual(summarizeShodanHost({ vulns: ["CVE-1"] }).knownVulnerabilities, ["CVE-1"]);
});

test("wei converts exactly, without floating point loss", () => {
  assert.equal(weiToEther("1000000000000000000"), "1");
  assert.equal(weiToEther("1500000000000000000"), "1.5");
  assert.equal(weiToEther("1"), "0.000000000000000001");
  assert.equal(weiToEther("0"), "0");
  assert.equal(weiToEther("123456789012345678901234"), "123456.789012345678901234");
  assert.equal(weiToEther("not a number"), "0");
});

test("Etherscan transactions: empty is an answer, an error is an error", () => {
  const rows = summarizeEtherscanTransactions({ status: "1", message: "OK", result: [{ hash: "0xa", from: "0x1", to: "0x2", value: "2500000000000000000", timeStamp: "1790000000", isError: "0" }] });
  assert.equal(rows[0].value, "2.5");
  assert.equal(rows[0].failed, false);
  assert.deepEqual(summarizeEtherscanTransactions({ status: "0", message: "No transactions found", result: [] }), []);
  assert.throws(() => summarizeEtherscanTransactions({ status: "0", message: "NOTOK", result: "Invalid API Key" }), /Invalid API Key/);
});
