import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { AgentLimitError } from "../../agent-errors";
import { seedBetaInvites, seedPaidAccounts } from "../../agent-test-support";
import { InMemoryFirestore } from "../../in-memory-firestore";
import { computerLeaseKey } from "../agent-computer";
import {
  desktopStepSeconds,
  isAgentDesktopAvailable,
  runAgentDesktopStep,
} from "./agent-desktop";
import {
  DesktopActionError,
  validateDesktopAction,
  type DesktopAction,
  type DesktopDriver,
} from "./desktop-driver";

const ENV = { AGENT_COMPUTER_ENABLED: "1", VERCEL: "1" };
const START = Date.parse("2026-10-08T12:00:00.000Z");
const PNG = Buffer.from("fake-png");

class Harness {
  readonly fake = new InMemoryFirestore();
  readonly db = this.fake.asFirestore();
  clock = START;
  acted: DesktopAction[] = [];
  owners: Array<string | null> = [];
  stops = 0;
  failOn: DesktopAction["type"] | null = null;

  desktopDriver: DesktopDriver = {
    open: async ({ agentId }) => {
      this.owners.push(agentId ?? null);
      this.clock += 2_000;
      return {
        width: 1024,
        height: 768,
        act: async (action) => {
          if (action.type === this.failOn) throw new Error("window not found");
          this.clock += 500;
          this.acted.push(action);
        },
        screenshot: async () => PNG,
        stop: async () => {
          this.stops += 1;
        },
      };
    },
    destroy: async () => undefined,
  };

  deps(env: Record<string, string | undefined> = ENV) {
    let ids = 0;
    return {
      desktopDriver: this.desktopDriver,
      env,
      now: () => this.clock,
      newId: () => `d${++ids}`,
    };
  }
}

test("a step runs the actions in order, returns a screenshot, pauses the machine and is metered", async () => {
  const harness = new Harness();
  await seedBetaInvites(harness.db, "alice");
  const actions: DesktopAction[] = [
    { type: "launch", app: "firefox" },
    { type: "click", x: 100, y: 200 },
    { type: "type", text: "hello" },
    { type: "key", keys: ["enter"] },
  ];
  const result = await runAgentDesktopStep(harness.db, "alice", { actions }, harness.deps());

  assert.deepEqual(harness.acted, actions);
  assert.equal(result.performed, 4);
  assert.equal(result.error, null);
  assert.equal(result.screenshot, PNG.toString("base64"));
  assert.equal(harness.stops, 1, "the desktop never keeps running between steps");
  assert.ok(result.secondsCharged >= 1);
  assert.equal(
    harness.fake.read(COLLECTIONS.WORK_AGENT_COMPUTER_LEASES, computerLeaseKey("alice", null, "desktop")),
    undefined,
    "the desktop lease is released"
  );
});

test("a failing action stops the step but still shows the screen", async () => {
  const harness = new Harness();
  await seedBetaInvites(harness.db, "alice");
  harness.failOn = "type";
  const result = await runAgentDesktopStep(
    harness.db,
    "alice",
    {
      actions: [
        { type: "click", x: 1, y: 1 },
        { type: "type", text: "x" },
        { type: "key", keys: ["enter"] },
      ],
    },
    harness.deps()
  );
  assert.equal(result.performed, 1);
  assert.deepEqual(result.error, { index: 1, message: "window not found" });
  assert.equal(result.screenshot, PNG.toString("base64"));
});

test("invalid actions are refused before any machine starts", async () => {
  const harness = new Harness();
  await seedBetaInvites(harness.db, "alice");
  await assert.rejects(
    runAgentDesktopStep(
      harness.db,
      "alice",
      { actions: [{ type: "click", x: 5000, y: 10 }] },
      harness.deps()
    ),
    /Action 1: \(5000, 10\) is off/
  );
  assert.deepEqual(harness.owners, []);
});

test("an uninvited account still has its one desktop", async () => {
  const harness = new Harness();
  // Agent work is invite-only, but every signed-in account keeps its one computer.
  await runAgentDesktopStep(harness.db, "nobody", { actions: [] }, harness.deps());
  assert.deepEqual(harness.owners, [null]);
});

test("a free account's one computer is either the shell or the desktop, not both at once", async () => {
  const harness = new Harness();
  await seedBetaInvites(harness.db, "alice");
  await harness.db.collection(COLLECTIONS.WORK_AGENT_COMPUTER_LEASES).doc("alice").set({
    user_id: "alice",
    expires_at: new Date(START + 60_000).toISOString(),
  });
  await assert.rejects(
    runAgentDesktopStep(harness.db, "alice", { actions: [] }, harness.deps()),
    (error: unknown) => error instanceof AgentLimitError && error.code === "computer_busy"
  );
});

test("a paid account's agents share its one desktop, like every account", async () => {
  const harness = new Harness();
  await seedPaidAccounts(harness.db, "payer");
  await runAgentDesktopStep(harness.db, "payer", { actions: [] }, harness.deps());
  await runAgentDesktopStep(harness.db, "payer", { actions: [] }, harness.deps());
  assert.deepEqual(harness.owners, [null, null]);
  // The desktop is still its own machine beside the shell computer.
  assert.notEqual(computerLeaseKey("payer", null, "desktop"), computerLeaseKey("payer", null));
});

test("action validation", () => {
  assert.throws(() => validateDesktopAction({ type: "key", keys: ["rm -rf /"] }), DesktopActionError);
  assert.throws(() => validateDesktopAction({ type: "open", target: "javascript:alert(1)" }), DesktopActionError);
  assert.throws(() => validateDesktopAction({ type: "launch", app: "sh; curl x" }), DesktopActionError);
  assert.throws(() => validateDesktopAction({ type: "wait", ms: 60_000 }), DesktopActionError);
  assert.deepEqual(validateDesktopAction({ type: "scroll", direction: "down" }), {
    type: "scroll",
    direction: "down",
    amount: 3,
  });
  assert.doesNotThrow(() => validateDesktopAction({ type: "open", target: "https://example.com" }));
  assert.doesNotThrow(() => validateDesktopAction({ type: "key", keys: ["ctrl", "c"] }));
});

test("step time and availability", () => {
  assert.equal(desktopStepSeconds([]), 10);
  assert.equal(desktopStepSeconds([{ type: "wait", ms: 3_000 }]), 15);
  assert.equal(isAgentDesktopAvailable({ AGENT_COMPUTER_ENABLED: "1" }), false);
  const host = { AGENT_HOSTED_COMPUTER: "1", AGENT_COMPUTER_ENABLED: "1", ORACLE_DESKTOP_URL: "https://desktops.example.com", ORACLE_DESKTOP_TOKEN: "t".repeat(40) };
  assert.equal(isAgentDesktopAvailable(host), true);
  // A configured host is still not offered unless the operator opts in to hosted computers.
  assert.equal(isAgentDesktopAvailable({ ...host, AGENT_HOSTED_COMPUTER: undefined }), false);
  // A stated provider budget of zero turns the host off.
  assert.equal(isAgentDesktopAvailable({ ...host, ORACLE_FREE_MONTHLY_SECONDS: "0" }), false);
});
