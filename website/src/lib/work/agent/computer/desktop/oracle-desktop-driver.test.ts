import assert from "node:assert/strict";
import test from "node:test";

import { createOracleHostClient, OracleHostError, oracleComputerNameFor, oracleHostConfigured } from "../providers/oracle-host-client";
import { COMPUTER_PROVIDERS, enabledProviders } from "../providers/provider-registry";
import { createOracleDesktopDriver, createOracleShellDriver } from "./oracle-desktop-driver";

const ENV = { ORACLE_DESKTOP_URL: "https://desktops.example.com/", ORACLE_DESKTOP_TOKEN: "t".repeat(40) };

type Call = { url: string; method: string; auth: string | null; body: string | null };

function fakeHost(handler: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    const body = init.body ? (typeof init.body === "string" ? init.body : Buffer.from(init.body as Uint8Array).toString("utf8")) : null;
    const call = { url: String(url), method: init.method ?? "GET", auth: headers.get("authorization"), body };
    calls.push(call);
    return handler(call);
  }) as unknown as typeof fetch;
  return { calls, client: createOracleHostClient(ENV, fetchImpl) };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

test("the host is on only when both its address and secret are set", () => {
  assert.equal(oracleHostConfigured(ENV), true);
  assert.equal(oracleHostConfigured({ ORACLE_DESKTOP_URL: ENV.ORACLE_DESKTOP_URL }), false);
  assert.deepEqual(enabledProviders("desktop", ENV).map((p) => p.id), ["oracle-desktop"]);
  assert.deepEqual(enabledProviders("shell", ENV).map((p) => p.id), ["oracle"]);
  // First in line, with no provider budget unless an operator sets one.
  assert.equal(COMPUTER_PROVIDERS[0].id, "oracle-desktop");
  assert.equal(COMPUTER_PROVIDERS[0].monthlyFreeSeconds(ENV), null);
  assert.equal(COMPUTER_PROVIDERS[0].monthlyFreeSeconds({ ...ENV, ORACLE_FREE_MONTHLY_SECONDS: "3600" }), 3600);
});

test("the secret never travels over plain http to another machine", () => {
  assert.throws(() => createOracleHostClient({ ...ENV, ORACLE_DESKTOP_URL: "http://203.0.113.5:8787" }), OracleHostError);
  assert.doesNotThrow(() => createOracleHostClient({ ...ENV, ORACLE_DESKTOP_URL: "http://127.0.0.1:8787" }));
});

test("a desktop step starts the owner's container, acts, looks, and leaves it running", async () => {
  const png = Buffer.from("png-bytes");
  const { calls, client } = fakeHost((call) => (call.url.endsWith("/screenshot") ? new Response(png) : json({ ok: true })));
  const session = await createOracleDesktopDriver(ENV, { client }).open({ userId: "user-1", timeoutMs: 1000 });
  await session.act({ type: "click", x: 5, y: 6 });
  assert.deepEqual(await session.screenshot(), png);
  await session.stop();

  const name = oracleComputerNameFor("user-1");
  assert.deepEqual(
    calls.map((call) => `${call.method} ${call.url.replace("https://desktops.example.com", "")}`),
    [`POST /v1/computers/${name}/start`, `POST /v1/computers/${name}/act`, `GET /v1/computers/${name}/screenshot`],
  );
  assert.ok(calls.every((call) => call.auth === `Bearer ${ENV.ORACLE_DESKTOP_TOKEN}`));
  assert.deepEqual(JSON.parse(calls[1].body ?? "{}"), { action: { type: "click", x: 5, y: 6 } });
});

test("off-screen actions are refused before the host is called", async () => {
  const { calls, client } = fakeHost(() => json({ ok: true }));
  const session = await createOracleDesktopDriver(ENV, { client }).open({ userId: "user-1", timeoutMs: 1000 });
  await assert.rejects(() => session.act({ type: "click", x: 5000, y: 0 }), /off the/);
  assert.equal(calls.length, 1);
});

test("two owners never share a container", () => {
  assert.notEqual(oracleComputerNameFor("user-1"), oracleComputerNameFor("user-2"));
  assert.match(oracleComputerNameFor("user-1"), /^[a-z0-9][a-z0-9-]{7,79}$/);
});

test("the shell runs commands and moves files in the same container", async () => {
  const { calls, client } = fakeHost((call) => {
    if (call.url.endsWith("/exec")) return json({ exitCode: 0, stdout: "hi\n", stderr: "", timedOut: false });
    if (call.url.includes("/list")) return json({ listing: "f\t12\ta.txt\nd\t0\tdownloads\n" });
    if (call.url.includes("/file") && call.method === "GET") return call.url.includes("missing") ? json({ error: "No" }, 404) : new Response("data");
    return json({ ok: true });
  });
  const session = await createOracleShellDriver(ENV, { client }).open({ userId: "user-1", timeoutMs: 1000 });
  assert.deepEqual(await session.run("echo hi", { timeoutMs: 20_000 }), { exitCode: 0, stdout: "hi\n", stderr: "" });
  assert.deepEqual(JSON.parse(calls[1].body ?? "{}"), { command: "echo hi", timeoutSeconds: 20 });
  await session.writeFile("/vercel/sandbox/a.txt", Buffer.from("x"));
  assert.equal((await session.readFile("/vercel/sandbox/a.txt"))?.toString(), "data");
  assert.equal(await session.readFile("/vercel/sandbox/missing"), null);
  assert.deepEqual(await session.list("/vercel/sandbox"), [
    { name: "a.txt", type: "file", sizeBytes: 12 },
    { name: "downloads", type: "directory", sizeBytes: null },
  ]);
});

test("a busy or unreachable host surfaces a readable error", async () => {
  const busy = fakeHost(() => json({ error: "All desktops on this machine are busy." }, 429));
  await assert.rejects(() => createOracleDesktopDriver(ENV, { client: busy.client }).open({ userId: "u", timeoutMs: 1 }), /busy/);
  const down = createOracleHostClient(ENV, (async () => {
    throw new Error("ECONNREFUSED");
  }) as unknown as typeof fetch);
  await assert.rejects(() => down.start("rearvy-agent-0123456789abcdef"), /unreachable/);
});
