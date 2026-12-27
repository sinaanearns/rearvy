import assert from "node:assert/strict";
import test from "node:test";

import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import {
  claimNextWebApiJob,
  DESKTOP_ONLINE_WINDOW_MS,
  enqueueWebApiJob,
  finishWebApiJob,
  getRunningWebApiJob,
  isWebApiDesktopOnline,
  parseWebApiJobInput,
  waitForWebApiJob,
} from "./jobs";

const noSleep = async () => undefined;

test("a job is claimed once by its owner's desktop, finished, read once, then removed", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const id = await enqueueWebApiJob(db, "owner-a", "verify", parseWebApiJobInput("verify", { site: "goodreads" }));

  assert.equal(await claimNextWebApiJob(db, "owner-b", { waitMs: 0, sleep: noSleep }), null, "another owner gets nothing");
  const claimed = await claimNextWebApiJob(db, "owner-a", { waitMs: 0, sleep: noSleep });
  assert.equal(claimed?.id, id);
  assert.equal(claimed?.kind, "verify");
  assert.equal(await claimNextWebApiJob(db, "owner-a", { waitMs: 0, sleep: noSleep }), null, "claimed only once");
  assert.ok(await getRunningWebApiJob(db, "owner-a", id));

  assert.equal(await finishWebApiJob(db, "owner-b", id, { ok: true, result: { ok: true } }), null);
  assert.ok(await finishWebApiJob(db, "owner-a", id, { ok: true, result: { ok: true, verified: 3 } }));
  assert.equal(await finishWebApiJob(db, "owner-a", id, { ok: true, result: {} }), null, "finished only once");

  const outcome = await waitForWebApiJob(db, "owner-a", id, { sleep: noSleep });
  assert.deepEqual(outcome, { status: "done", result: { ok: true, verified: 3 }, error: null });
  assert.equal(await getRunningWebApiJob(db, "owner-a", id), null);
});

test("a poll marks the desktop online for the online window", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const start = Date.parse("2026-10-09T12:00:00.000Z");
  assert.equal(await isWebApiDesktopOnline(db, "owner-a", start), false);
  await claimNextWebApiJob(db, "owner-a", { waitMs: 0, sleep: noSleep, now: () => start });
  assert.equal(await isWebApiDesktopOnline(db, "owner-a", start + DESKTOP_ONLINE_WINDOW_MS), true);
  assert.equal(await isWebApiDesktopOnline(db, "owner-a", start + DESKTOP_ONLINE_WINDOW_MS + 1), false);
  assert.equal(await isWebApiDesktopOnline(db, "owner-b", start), false);
});

test("a job nobody claims is withdrawn after the grace period", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const start = Date.parse("2026-10-09T12:00:00.000Z");
  let clock = start;
  const id = await enqueueWebApiJob(db, "owner-a", "login", parseWebApiJobInput("login", { site: "linkedin" }), start);
  const outcome = await waitForWebApiJob(db, "owner-a", id, {
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
  });
  assert.deepEqual(outcome, { status: "not_picked_up" });
  assert.equal(await claimNextWebApiJob(db, "owner-a", { waitMs: 0, sleep: noSleep, now: () => clock }), null);
});

test("a claimed job that never finishes times out at its deadline", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const start = Date.parse("2026-10-09T12:00:00.000Z");
  let clock = start;
  const id = await enqueueWebApiJob(db, "owner-a", "call", parseWebApiJobInput("call", { site: "x", op: "getUser", args: {} }), start);
  await claimNextWebApiJob(db, "owner-a", { waitMs: 0, sleep: noSleep, now: () => clock });
  const outcome = await waitForWebApiJob(db, "owner-a", id, {
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
  });
  assert.deepEqual(outcome, { status: "timed_out" });
  assert.ok(clock - start >= 75_000);
});

test("job inputs are validated: https only, sane names, no extra flags", () => {
  assert.throws(() => parseWebApiJobInput("scout", { url: "http://example.com" }), /https/);
  assert.throws(() => parseWebApiJobInput("teach", { site: "Bad Site", op: "x", trigger: "https://a.com/{q}", example: { q: "abc" } }));
  assert.throws(() => parseWebApiJobInput("call", { site: "x", op: "--allow-writes" }));
  const teach = parseWebApiJobInput("teach", {
    site: "hn-demo",
    op: "links",
    trigger: "https://news.ycombinator.com/from?site={domain}",
    example: { domain: "github.com" },
    example2: { domain: "github.io" },
    match: { path: "/from" },
    html: { items: "tr.athing", fields: { title: ".titleline > a" } },
  });
  assert.equal(teach.site, "hn-demo");
});
