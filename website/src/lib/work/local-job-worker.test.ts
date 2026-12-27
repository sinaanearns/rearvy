import assert from "node:assert/strict";
import test from "node:test";

import { MAX_CONCURRENT_JOBS, runLocalJobLoop, type LocalJobBridge } from "./local-job-worker";

type Call = { url: string; method: string; body: Record<string, unknown> | null };

function harness(responses: Array<(call: Call) => { status: number; body: unknown }>) {
  const calls: Call[] = [];
  const controller = new AbortController();
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const call = {
      url: String(url),
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null,
    };
    calls.push(call);
    const next = responses.shift();
    if (!next) {
      controller.abort();
      return new Response("{}", { status: 200 });
    }
    const { status, body } = next(call);
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { calls, controller, fetchImpl };
}

const identity = async () => ({ installId: "0f8e0c6a-1111-4222-8333-444455556666", deviceName: "PC", platform: "win32", capabilities: ["terminal"] });
const auth = async () => ({ userId: "u1", token: "t" });
const noSleep = async () => undefined;

test("pairs, claims a job, runs it and reports the outcome", async () => {
  const ran: string[] = [];
  const bridge: LocalJobBridge = {
    identity,
    run: async (job) => {
      ran.push(job.id);
      return { status: "completed", result: { stdout: ["ok"] }, error: null };
    },
  };
  const { calls, controller, fetchImpl } = harness([
    () => ({ status: 200, body: { ok: true, device: { id: "desktop_abc" } } }),
    () => ({ status: 200, body: { jobs: [{ id: "job-1", job_type: "terminal", payload: {} }] } }),
    () => ({ status: 200, body: { ok: true } }),
    () => ({ status: 200, body: { jobs: [] } }),
  ]);

  await runLocalJobLoop({ bridge, getAuth: auth, signal: controller.signal, fetchImpl, sleep: noSleep });

  assert.deepEqual(calls[0].body, {
    action: "register-desktop",
    installId: "0f8e0c6a-1111-4222-8333-444455556666",
    deviceName: "PC",
    capabilities: ["terminal"],
  });
  assert.match(calls[1].url, /deviceId=desktop_abc&limit=3$/);
  assert.deepEqual(ran, ["job-1"]);
  const finish = calls.find((call) => call.body?.action === "finish");
  assert.deepEqual(finish?.body, {
    action: "finish",
    deviceId: "desktop_abc",
    jobId: "job-1",
    status: "completed",
    result: { stdout: ["ok"] },
    error: null,
  });
});

test("a busy PC keeps polling for its heartbeat but asks for no more work", async () => {
  const pending: Array<() => void> = [];
  const bridge: LocalJobBridge = {
    identity,
    run: () => new Promise((resolve) => pending.push(() => resolve({ status: "completed", result: null, error: null }))),
  };
  const jobs = Array.from({ length: MAX_CONCURRENT_JOBS }, (_, i) => ({ id: `j${i}`, job_type: "terminal", payload: {} }));
  const { calls, controller, fetchImpl } = harness([
    () => ({ status: 200, body: { device: { id: "d" } } }),
    () => ({ status: 200, body: { jobs } }),
    () => ({ status: 200, body: { jobs: [] } }),
  ]);
  await runLocalJobLoop({ bridge, getAuth: auth, signal: controller.signal, fetchImpl, sleep: noSleep });
  assert.match(calls[2].url, /limit=0$/);
  assert.equal(pending.length, MAX_CONCURRENT_JOBS);
});

test("a removed PC stops asking for work, and a lost device row pairs again", async () => {
  const bridge: LocalJobBridge = { identity, run: async () => ({ status: "completed", result: null, error: null }) };
  const { calls, controller, fetchImpl } = harness([
    () => ({ status: 200, body: { device: { id: "d1" } } }),
    () => ({ status: 404, body: { error: "Paired device not found." } }),
    () => ({ status: 403, body: { error: "This PC was removed from your account." } }),
  ]);
  await runLocalJobLoop({ bridge, getAuth: auth, signal: controller.signal, fetchImpl, sleep: noSleep });
  assert.equal(calls[2].body?.action, "register-desktop");
  // After the 403 it registers again (rarely) rather than polling jobs as a removed device.
  assert.equal(calls[3].body?.action, "register-desktop");
});

test("a job the bridge throws on is reported failed, never left running", async () => {
  const bridge: LocalJobBridge = {
    identity,
    run: async () => {
      throw new Error("IPC gone");
    },
  };
  const { calls, controller, fetchImpl } = harness([
    () => ({ status: 200, body: { device: { id: "d" } } }),
    () => ({ status: 200, body: { jobs: [{ id: "j", job_type: "terminal", payload: {} }] } }),
    () => ({ status: 200, body: { ok: true } }),
    () => ({ status: 200, body: { jobs: [] } }),
  ]);
  await runLocalJobLoop({ bridge, getAuth: auth, signal: controller.signal, fetchImpl, sleep: noSleep });
  const finish = calls.find((call) => call.body?.action === "finish");
  assert.equal(finish?.body?.status, "failed");
  assert.equal(finish?.body?.error, "IPC gone");
});
