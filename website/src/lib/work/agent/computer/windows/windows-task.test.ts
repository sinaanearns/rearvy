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

test("simple launches use one VM shortcut without capturing or uploading a screenshot", async () => {
  for (const [instruction, key] of [
    ["open settings", "win+i"],
    [" Please open Windows Settings. ", "win+i"],
    ["launch file explorer", "win+e"],
    ["show task manager", "ctrl+shift+esc"],
  ] as const) {
    const acted: unknown[] = [];
    const bridge = fakeBridge(acted);
    bridge.screenshot = async () => assert.fail("unexpected screenshot");
    const result = await runWindowsTask({
      instruction, bridge, decide: async () => assert.fail("unexpected provider call"),
    });
    assert.equal(result.outcome, "done");
    assert.equal(result.steps, 1);
    assert.deepEqual(acted, [{ type: "press", key }]);
  }
});

test("compound and app-specific requests reach the planner intact", async () => {
  for (const instruction of ["open settings and change the display", "open browser settings", "do not open settings"]) {
    const acted: unknown[] = [];
    const result = await runWindowsTask({
      instruction, bridge: fakeBridge(acted),
      decide: async (input) => {
        assert.equal(input.instruction, instruction);
        return { status: "stuck", say: "Need vision." };
      },
    });
    assert.equal(result.outcome, "stuck");
    assert.deepEqual(acted, []);
  }
});

test("shortcuts respect cancellation, step limits and rejected key presses", async () => {
  const acted: unknown[] = [];
  const bridge = fakeBridge(acted);
  const input = { instruction: "open settings", bridge, decide: async () => assert.fail("unexpected planner call") };
  assert.equal((await runWindowsTask({ ...input, signal: AbortSignal.abort() })).outcome, "stopped");
  assert.equal((await runWindowsTask({ ...input, maxSteps: 0 })).outcome, "out_of_steps");
  assert.deepEqual(acted, []);
  bridge.act = async () => ({ ok: false });
  assert.equal((await runWindowsTask(input)).outcome, "stuck");
});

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
