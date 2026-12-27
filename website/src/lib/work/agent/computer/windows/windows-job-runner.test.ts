import assert from "node:assert/strict";
import test from "node:test";

import type { WindowsComputerBridge, WindowsVmStatus } from "./windows-bridge";
import { createWindowsJobRunner } from "./windows-job-runner";

function bridgeWith(states: WindowsVmStatus["state"][], acted: unknown[] = []): WindowsComputerBridge {
  let index = 0;
  const current = (): WindowsVmStatus => ({ state: states[Math.min(index, states.length - 1)], screenPort: 5900 });
  return {
    preflight: async () => ({ ok: true, checks: [], installedBefore: true, docker: "running", next: "start" }),
    startDocker: async () => ({ started: true }),
    installDocker: async () => ({ method: "winget" }),
    status: async () => {
      const status = current();
      index += 1;
      return status;
    },
    start: async () => current(),
    stop: async () => current(),
    remove: async () => current(),
    screenshot: async () => ({ width: 1280, height: 800, jpegBase64: "abc" }),
    act: async (action) => {
      acted.push(action);
      return { ok: true };
    },
  };
}

const job = (payload: Record<string, unknown>) => ({ id: "j1", job_type: "windows_computer", payload });
const stepsFor = (...steps: unknown[]) => async () => ({ step: steps.shift() });

test("a ready computer runs the task and reports the result", async () => {
  const acted: unknown[] = [];
  const replies = [
    { status: "continue", say: "Opening Start", action: { type: "press", key: "win" } },
    { status: "done", say: "The Start menu is open." },
  ];
  const run = createWindowsJobRunner({
    getBridge: () => bridgeWith(["ready"], acted),
    authFetch: stepsFor(...replies),
    sleep: async () => {},
  });
  const outcome = await run(job({ instruction: "open start" }));
  assert.equal(outcome.status, "completed");
  assert.deepEqual(outcome.result, { outcome: "done", say: "The Start menu is open.", steps: 1 });
  assert.deepEqual(acted, [{ type: "press", key: "win" }]);
});

test("a computer that was never set up fails with a reason and installs nothing", async () => {
  const run = createWindowsJobRunner({ getBridge: () => bridgeWith(["not-installed"]), authFetch: stepsFor(), sleep: async () => {} });
  const outcome = await run(job({ instruction: "open edge" }));
  assert.equal(outcome.status, "failed");
  assert.match(outcome.error ?? "", /not set up/);
});

test("a stopped computer is turned on and waited for", async () => {
  const run = createWindowsJobRunner({
    getBridge: () => bridgeWith(["stopped", "starting", "ready"]),
    authFetch: stepsFor({ status: "done", say: "ok" }),
    sleep: async () => {},
  });
  assert.equal((await run(job({ instruction: "x y" }))).status, "completed");
});

test("without the app, or without an instruction, it fails plainly", async () => {
  const noApp = createWindowsJobRunner({ getBridge: () => null, authFetch: stepsFor() });
  assert.match((await noApp(job({ instruction: "open edge" }))).error ?? "", /Windows app/);
  const empty = createWindowsJobRunner({ getBridge: () => bridgeWith(["ready"]), authFetch: stepsFor() });
  assert.match((await empty(job({}))).error ?? "", /no instruction/);
});
