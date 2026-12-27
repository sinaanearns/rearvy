import assert from "node:assert/strict";
import test from "node:test";

process.env.INTEGRATION_ENCRYPTION_KEY ??= "b".repeat(64);

import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import type { CloudCallInput, CloudCallOutput } from "./cloud-call";
import { claimNextWebApiJob, finishWebApiJob, recordDesktopSeen } from "./jobs";
import { callWebApi, listWebApiOperations, listWebApiSites, runWebApiDesktopTask } from "./service";
import { getWebApiSiteRecord, syncWebApiSite } from "./store";
import { fixtureSpec } from "./test-fixtures";

const publicUrl = async () => ({ ok: true as const });

function cloudReturning(result: CloudCallOutput["result"], extra: Partial<CloudCallOutput> = {}) {
  const calls: CloudCallInput[] = [];
  const cloudCall = async (input: CloudCallInput): Promise<CloudCallOutput> => {
    calls.push(input);
    return { result, sessionText: null, healedSpec: null, ...extra };
  };
  return { calls, cloudCall };
}

/** A sleep that plays the desktop: whenever the tool waits, the desktop claims and answers. */
function desktopAnswering(db: FirebaseFirestore.Firestore, userId: string, answer: Record<string, unknown>) {
  const handled: string[] = [];
  return {
    handled,
    sleep: async () => {
      const job = await claimNextWebApiJob(db, userId, { waitMs: 0, sleep: async () => undefined });
      if (job) {
        handled.push(`${job.kind}:${JSON.stringify(job.input)}`);
        await finishWebApiJob(db, userId, job.id, { ok: true, result: answer });
      }
    },
  };
}

test("bundled and learned sites are listed together; writes are never offered", async () => {
  const db = new InMemoryFirestore().asFirestore();
  await syncWebApiSite(db, "owner-a", { site: "fixture", spec: fixtureSpec("https://example.com") });
  const sites = await listWebApiSites(db, "owner-a");
  const names = sites.map((site) => site.site);
  for (const bundled of ["google-flights", "hacker-news", "goodreads", "linkedin"]) assert.ok(names.includes(bundled), bundled);
  assert.deepEqual(sites.find((site) => site.site === "fixture")?.operations, ["search"]);
  assert.equal((await listWebApiSites(db, "owner-b")).some((site) => site.site === "fixture"), false);

  const ops = await listWebApiOperations(db, "owner-a", "hacker-news");
  assert.ok(ops.operations.some((operation) => operation.op === "search"));
  assert.ok(ops.notes, "the bundled notes come along");
});

test("a call answers from the cloud at tier 1 and stores the refreshed session", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const { calls, cloudCall } = cloudReturning(
    { ok: true, class: "ok", tier: 1, data: [{ title: "x" }] },
    { sessionText: JSON.stringify({ cookies: [{ name: "a", value: "cookie-value-123456" }], values: {} }) }
  );
  const response = await callWebApi(db, "owner-a", { site: "hacker-news", op: "search", args: { query: "sqlite" } }, { cloudCall, sleep: async () => undefined });
  assert.equal(response.ok, true);
  assert.equal(response.ranOn, "cloud");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].learnedSpec, null, "a bundled site sends no spec");
  assert.equal((await getWebApiSiteRecord(db, "owner-a", "hacker-news"))?.logged_in, true);
});

test("a blocked cloud call moves to the open desktop app", async () => {
  const memory = new InMemoryFirestore();
  const db = memory.asFirestore();
  await recordDesktopSeen(db, "owner-a");
  const { cloudCall } = cloudReturning({ ok: false, class: "blocked", reason: "Cloudflare challenge" });
  const desktop = desktopAnswering(db, "owner-a", { ok: true, class: "ok", tier: 2, data: [1, 2] });
  const response = await callWebApi(db, "owner-a", { site: "amazon", op: "search", args: { k: "kettle" } }, { cloudCall, sleep: desktop.sleep });
  assert.equal(response.ok, true);
  assert.equal(response.ranOn, "desktop");
  assert.equal(response.tier, 2);
  assert.deepEqual(response.cloudAttempt, { class: "blocked", reason: "Cloudflare challenge" });
  assert.equal(desktop.handled.length, 1);
  assert.match(desktop.handled[0], /^call:/);
});

test("without the desktop, a blocked call says how to get it done instead", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const { cloudCall } = cloudReturning({ ok: false, class: "auth", reason: "HTTP 401" });
  const response = await callWebApi(db, "owner-a", { site: "linkedin", op: "getProfile", args: {} }, { cloudCall, sleep: async () => undefined });
  assert.equal(response.ok, false);
  assert.equal(response.class, "auth");
  assert.equal(response.ranOn, "cloud");
  assert.match(response.next ?? "", /webApiLogin/);
  assert.doesNotMatch(response.next ?? "", /api-anything /, "never a CLI command the agent cannot run");
});

test("a learned spec pointing at a private address never runs in the cloud", async () => {
  const db = new InMemoryFirestore().asFirestore();
  await syncWebApiSite(db, "owner-a", { site: "fixture", spec: fixtureSpec("https://169.254.169.254") });
  const { calls, cloudCall } = cloudReturning({ ok: true, class: "ok", tier: 1 });
  const response = await callWebApi(
    db,
    "owner-a",
    { site: "fixture", op: "search", args: { q: "x" } },
    { cloudCall, sleep: async () => undefined, assertPublicUrl: async () => ({ ok: false, reason: "its request address is private." }) }
  );
  assert.equal(response.ok, false);
  assert.equal(response.class, "refused");
  assert.equal(calls.length, 0);
});

test("the real address check refuses loopback and plain HTTP", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const { calls, cloudCall } = cloudReturning({ ok: true, class: "ok", tier: 1 });
  for (const origin of ["https://127.0.0.1:8443", "http://example.com", "https://localhost"]) {
    await syncWebApiSite(db, "owner-a", { site: "fixture", spec: fixtureSpec(origin) });
    const response = await callWebApi(db, "owner-a", { site: "fixture", op: "search", args: { q: "x" } }, { cloudCall, sleep: async () => undefined });
    assert.equal(response.class, "refused", origin);
  }
  assert.equal(calls.length, 0);
});

test("write operations and unknown operations are refused without a request", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const spec = fixtureSpec("https://example.com");
  spec.operations.push({ ...spec.operations[0], name: "postComment", readOnly: false });
  await syncWebApiSite(db, "owner-a", { site: "fixture", spec });
  const { calls, cloudCall } = cloudReturning({ ok: true, class: "ok", tier: 1 });
  const deps = { cloudCall, sleep: async () => undefined, assertPublicUrl: publicUrl };

  const write = await callWebApi(db, "owner-a", { site: "fixture", op: "postComment", args: {} }, deps);
  assert.equal(write.class, "refused");
  const unknown = await callWebApi(db, "owner-a", { site: "fixture", op: "nope", args: {} }, deps);
  assert.equal(unknown.class, "input");
  const missing = await callWebApi(db, "owner-a", { site: "no-such-site", op: "search", args: {} }, deps);
  assert.equal(missing.class, "input");
  assert.equal(calls.length, 0);
  assert.deepEqual((await listWebApiOperations(db, "owner-a", "fixture")).operations.map((operation) => operation.op), ["search"]);
});

test("an operation that needs a real browser goes straight to the desktop", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const spec = fixtureSpec("https://example.com");
  spec.operations[0].minTier = 3;
  await syncWebApiSite(db, "owner-a", { site: "fixture", spec });
  const { calls, cloudCall } = cloudReturning({ ok: true, class: "ok", tier: 1 });

  const offline = await callWebApi(db, "owner-a", { site: "fixture", op: "search", args: { q: "x" } }, { cloudCall, sleep: async () => undefined, assertPublicUrl: publicUrl });
  assert.equal(offline.ok, false);
  assert.match(offline.next ?? "", /desktop app/);

  await recordDesktopSeen(db, "owner-a");
  const desktop = desktopAnswering(db, "owner-a", { ok: true, class: "ok", tier: 3, data: [] });
  const online = await callWebApi(db, "owner-a", { site: "fixture", op: "search", args: { q: "x" } }, { cloudCall, sleep: desktop.sleep, assertPublicUrl: publicUrl });
  assert.equal(online.ranOn, "desktop");
  assert.equal(calls.length, 0);
});

test("teaching needs the desktop app, and is handed to it when open", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const input = {
    site: "hn-demo",
    op: "links",
    trigger: "https://news.ycombinator.com/from?site={domain}",
    example: { domain: "github.com" },
    example2: { domain: "github.io" },
    match: { path: "/from" },
  };
  const offline = await runWebApiDesktopTask(db, "owner-a", "teach", input);
  assert.equal(offline.ok, false);

  await recordDesktopSeen(db, "owner-a");
  const desktop = desktopAnswering(db, "owner-a", { ok: true, site: "hn-demo", op: "links" });
  const online = await runWebApiDesktopTask(db, "owner-a", "teach", input, { sleep: desktop.sleep });
  assert.equal(online.ok, true);
  assert.match(desktop.handled[0], /^teach:/);
});
