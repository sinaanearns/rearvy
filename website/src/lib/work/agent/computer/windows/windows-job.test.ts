import assert from "node:assert/strict";
import test from "node:test";
import type { Firestore } from "firebase-admin/firestore";

import { runOnWindowsComputer } from "./windows-job";

type Doc = Record<string, unknown>;

/** A tiny in-memory Firestore: just the collections and calls the Windows job code makes. */
function fakeDb(options: { devices: Doc[]; finish?: (job: Doc) => Doc | null }) {
  const jobs = new Map<string, Doc>();
  let counter = 0;
  const db = {
    collection(name: string) {
      if (name.includes("paired_devices") || name === "work_paired_devices") {
        return { where: () => ({ get: async () => ({ docs: options.devices.map((data, index) => ({ id: `d${index}`, data: () => data })) }) }) };
      }
      return {
        doc(id?: string) {
          const key = id ?? `job${(counter += 1)}`;
          return {
            id: key,
            set: async (value: Doc, setOptions?: { merge?: boolean }) => {
              jobs.set(key, setOptions?.merge ? { ...(jobs.get(key) ?? {}), ...value } : value);
            },
            get: async () => {
              const current = jobs.get(key);
              const next = current && options.finish ? options.finish(current) : null;
              if (next) jobs.set(key, { ...current, ...next });
              return { exists: jobs.has(key), data: () => jobs.get(key) };
            },
          };
        },
      };
    },
  };
  return { db: db as unknown as Firestore, jobs };
}

const NOW = Date.parse("2026-10-20T10:00:00Z");
const onlineDevice = { user_id: "u1", device_type: "desktop", status: "active", last_seen_at: "2026-10-20T09:59:30Z" };

test("no online PC means nothing is queued and the owner is told what to do", async () => {
  const { db, jobs } = fakeDb({ devices: [{ ...onlineDevice, last_seen_at: "2026-10-20T09:00:00Z" }] });
  const result = await runOnWindowsComputer(db, "u1", "open edge", { now: () => NOW, sleep: async () => {} });
  assert.equal(result.status, "offline");
  assert.match(result.say, /Windows app/);
  assert.equal(jobs.size, 0);
});

test("a queued job returns what the desktop app reports", async () => {
  const { db, jobs } = fakeDb({
    devices: [onlineDevice],
    finish: () => ({ status: "completed", result: { outcome: "done", say: "Edge is open." } }),
  });
  const result = await runOnWindowsComputer(db, "u1", "open edge", { now: () => NOW, sleep: async () => {} });
  assert.deepEqual(result, { status: "done", say: "Edge is open." });
  const [job] = [...jobs.values()];
  assert.equal(job.job_type, "windows_computer");
  assert.deepEqual(job.payload, { instruction: "open edge" });
});

test("a stuck task is reported as not done, and a failed job carries its reason", async () => {
  const stuck = fakeDb({ devices: [onlineDevice], finish: () => ({ status: "completed", result: { outcome: "stuck", say: "I need the password." } }) });
  assert.deepEqual(await runOnWindowsComputer(stuck.db, "u1", "sign in", { now: () => NOW, sleep: async () => {} }), { status: "failed", say: "I need the password." });
  const failed = fakeDb({ devices: [onlineDevice], finish: () => ({ status: "failed", error: "Windows is off." }) });
  assert.deepEqual(await runOnWindowsComputer(failed.db, "u1", "x", { now: () => NOW, sleep: async () => {} }), { status: "failed", say: "Windows is off." });
});

test("a task that outlasts the wait keeps running and says so", async () => {
  const { db } = fakeDb({ devices: [onlineDevice] });
  let clock = NOW;
  const result = await runOnWindowsComputer(db, "u1", "long job", {
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    waitMs: 10_000,
  });
  assert.equal(result.status, "running");
});
