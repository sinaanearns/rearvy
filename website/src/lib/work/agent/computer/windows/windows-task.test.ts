import assert from "node:assert/strict";
import test from "node:test";

import type { WindowsStep } from "./windows-actions";
import type { WindowsComputerBridge } from "./windows-bridge";
import { runWindowsTask, settleMs } from "./windows-task";

function fakeBridge(acted: unknown[]): WindowsComputerBridge {
  return {
    preflight: async () => ({ ok: true, checks: [], installedBefore: false, docker: "running", next: "create" }),
    startDocker: async () => ({ started: true }),
    installDocker: async () => ({ method: "winget" }),
    status: async () => ({ state: "ready", screenPort: 5900 }),
    start: async () => ({ state: "ready", screenPort: 5900 }),
    stop: async () => ({ state: "stopped", screenPort: 5900 }),
    remove: async () => ({ state: "not-installed", screenPort: 5900 }),
    screenshot: async () => ({ width: 1280, height: 720, jpegBase64: "abc" }),
    act: async (action) => {
      acted.push(action);
      return { ok: true };
    },
  };
}

test("it looks, acts and repeats until the AI says it is done", async () => {
  const acted: unknown[] = [];
  const steps: WindowsStep[] = [
    { status: "continue", say: "Opening Start", action: { type: "press", key: "win" } },
    { status: "continue", say: "Typing the name", action: { type: "type", text: "code" } },
    { status: "done", say: "VS Code is open." },
  ];
  const seenHistory: string[][] = [];
  const result = await runWindowsTask({
    bridge: fakeBridge(acted),
    instruction: "open vs code",
    decide: async (input) => {
      seenHistory.push([...input.history]);
      return steps.shift()!;
    },
  });
  assert.deepEqual(result, { outcome: "done", say: "VS Code is open.", steps: 2 });
  assert.deepEqual(acted, [{ type: "press", key: "win" }, { type: "type", text: "code" }]);
  assert.equal(seenHistory[2].length, 2);
});

test("a stuck AI stops the task with its reason", async () => {
  const result = await runWindowsTask({
    bridge: fakeBridge([]),
    instruction: "sign in",
    decide: async () => ({ status: "stuck", say: "I need the password." }),
  });
  assert.equal(result.outcome, "stuck");
  assert.equal(result.say, "I need the password.");
});

test("it stops at the step limit and when the owner presses stop", async () => {
  const forever = async (): Promise<WindowsStep> => ({ status: "continue", say: "Waiting", action: { type: "wait", ms: 0 } });
  const limited = await runWindowsTask({ bridge: fakeBridge([]), instruction: "x", decide: forever, maxSteps: 2 });
  assert.equal(limited.outcome, "out_of_steps");

  const controller = new AbortController();
  controller.abort();
  const stopped = await runWindowsTask({ bridge: fakeBridge([]), instruction: "x", decide: forever, signal: controller.signal });
  assert.equal(stopped.outcome, "stopped");
});

test("a chained reply runs every action in order within one round trip", async () => {
  const acted: unknown[] = [];
  let decisions = 0;
  const result = await runWindowsTask({
    bridge: fakeBridge(acted),
    instruction: "open edge",
    decide: async () => {
      decisions += 1;
      if (decisions === 1) {
        return {
          status: "continue",
          say: "Opening Edge",
          actions: [{ type: "press", key: "win" }, { type: "type", text: "edge" }, { type: "press", key: "tab" }],
        } as WindowsStep;
      }
      return { status: "done", say: "Edge is open." };
    },
  });
  assert.equal(result.outcome, "done");
  assert.equal(decisions, 2);
  assert.deepEqual(acted, [{ type: "press", key: "win" }, { type: "type", text: "edge" }, { type: "press", key: "tab" }]);
});

test("pressing stop part way through a chain stops before the next action", async () => {
  const acted: unknown[] = [];
  const controller = new AbortController();
  const bridge = fakeBridge(acted);
  const act = bridge.act;
  bridge.act = async (action) => {
    const outcome = await act(action);
    controller.abort();
    return outcome;
  };
  const result = await runWindowsTask({
    bridge,
    instruction: "open edge",
    signal: controller.signal,
    decide: async () => ({ status: "continue", say: "Opening", actions: [{ type: "press", key: "win" }, { type: "type", text: "edge" }] }) as WindowsStep,
  });
  assert.equal(result.outcome, "stopped");
  assert.equal(acted.length, 1);
});

test("how long to wait after a move depends on the move", () => {
  assert.equal(settleMs({ type: "press", key: "Enter" }), 1_200);
  assert.equal(settleMs({ type: "type", text: "a" }), 150);
  assert.equal(settleMs({ type: "wait", ms: 500 }), 0);
  assert.ok(settleMs({ type: "click", x: 1, y: 1 }) < 700);
});
