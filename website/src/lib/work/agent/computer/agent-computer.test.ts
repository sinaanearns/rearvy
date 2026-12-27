import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { AgentLimitError } from "../agent-errors";
import { InMemoryFirestore } from "../in-memory-firestore";
import { seedBetaInvites, seedPaidAccounts } from "../agent-test-support";
import { agentUsageDocumentId } from "../agent-usage-ledger";
import {
  computerLeaseKey,
  listAgentComputerFiles,
  readAgentComputerFile,
  resetAgentComputer,
  runAgentComputerCommand,
  withAgentComputer,
  writeAgentComputerFile,
} from "./agent-computer";
import { computerNameFor, computerNameForUser } from "./computer-driver";
import type {
  ComputerCommandResult,
  ComputerDriver,
  ComputerSession,
} from "./computer-driver";

const ENV = { AGENT_COMPUTER_ENABLED: "1", VERCEL: "1" };
const START = Date.parse("2026-09-10T12:00:00.000Z");

class Harness {
  readonly fake = new InMemoryFirestore();
  readonly db = this.fake.asFirestore();
  clock = START;
  opens = 0;
  stops = 0;
  destroyed: string[] = [];
  openError: Error | null = null;
  lastTimeoutMs: number | null = null;
  files = new Map<string, Buffer>();
  /** Seconds a command "takes" on the fake clock. */
  commandTakes = 12;
  runResult: ComputerCommandResult = { exitCode: 0, stdout: "ok\n", stderr: "" };
  runError: Error | null = null;
  onRun: (() => Promise<void>) | null = null;

  driver: ComputerDriver = {
    open: async ({ timeoutMs }) => {
      if (this.openError) throw this.openError;
      this.opens += 1;
      this.lastTimeoutMs = timeoutMs;
      this.clock += 2_000; // boot
      const session: ComputerSession = {
        run: async (_command, options) => {
          this.lastTimeoutMs = options.timeoutMs;
          if (this.onRun) await this.onRun();
          this.clock += this.commandTakes * 1_000;
          if (this.runError) throw this.runError;
          return this.runResult;
        },
        writeFile: async (path, content) => {
          this.clock += 1_000;
          this.files.set(path, content);
        },
        readFile: async (path) => {
          this.clock += 1_000;
          return this.files.get(path) ?? null;
        },
        list: async () => {
          this.clock += 1_000;
          return [{ name: "a.txt", type: "file", sizeBytes: 3 }];
        },
        stop: async () => {
          this.stops += 1;
          this.clock += 1_000;
        },
      };
      return session;
    },
    destroy: async ({ userId }) => {
      this.destroyed.push(userId);
    },
  };

  deps(env: Record<string, string | undefined> = ENV) {
    return { driver: this.driver, env, now: () => this.clock, newId: () => `s${++this.ids}` };
  }
  private ids = 0;

  usedSeconds(userId: string) {
    const doc = this.fake.read(
      COLLECTIONS.WORK_AGENT_USAGE,
      agentUsageDocumentId(userId, "2026-09")
    );
    return ((doc?.used as Record<string, number> | undefined)?.coding_seconds ?? 0) as number;
  }

  reservations() {
    return Object.values(this.fake.all(COLLECTIONS.WORK_AGENT_USAGE_RESERVATIONS)) as Array<{
      status: string;
      units: number;
      kind: string;
    }>;
  }

  lease(userId: string) {
    return this.fake.read(COLLECTIONS.WORK_AGENT_COMPUTER_LEASES, userId);
  }
}

async function betaHarness(userId = "alice") {
  const harness = new Harness();
  await seedBetaInvites(harness.db, userId);
  return harness;
}

function assertLimit(code: string) {
  return (error: unknown) => {
    assert.ok(error instanceof AgentLimitError, String(error));
    assert.equal(error.code, code);
    return true;
  };
}

test("the cloud computer is off until it is switched on, and nothing starts or is charged", async () => {
  const harness = await betaHarness();

  await assert.rejects(
    runAgentComputerCommand(harness.db, "alice", { command: "echo hi" }, harness.deps({})),
    assertLimit("computer_unavailable")
  );
  await assert.rejects(
    runAgentComputerCommand(
      harness.db,
      "alice",
      { command: "echo hi" },
      harness.deps({ AGENT_COMPUTER_ENABLED: "1" })
    ),
    /no provider credentials/
  );

  assert.equal(harness.opens, 0);
  assert.deepEqual(harness.reservations(), []);
});

test("an account that is not invited to agent work still gets its one computer", async () => {
  const harness = new Harness();

  const result = await runAgentComputerCommand(
    harness.db,
    "mallory",
    { command: "echo hi" },
    harness.deps()
  );

  assert.equal(result.exitCode, 0);
  assert.equal(harness.opens, 1);
});

test("a command runs on the machine, which is stopped afterwards and charged for the seconds it used", async () => {
  const harness = await betaHarness();

  const result = await runAgentComputerCommand(
    harness.db,
    "alice",
    { command: "python3 -c 'print(1)'" },
    harness.deps()
  );

  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, "ok\n");
  assert.equal(harness.opens, 1);
  assert.equal(harness.stops, 1, "the machine never keeps running after a call");
  // boot 2s + command 12s + stop 1s of wall clock
  assert.equal(result.secondsCharged, 15);
  assert.equal(harness.usedSeconds("alice"), 15, "the unused part of the 60s reservation is refunded");
  assert.equal(result.secondsRemaining, null, "no per-user computer time");
  assert.deepEqual(harness.reservations().map((entry) => entry.status), ["committed"]);
  assert.equal(harness.lease("alice"), undefined, "the lease is released");
});

test("the machine gets a timeout that fits inside what was reserved", async () => {
  const harness = await betaHarness();

  await runAgentComputerCommand(harness.db, "alice", { command: "sleep 1", timeoutSeconds: 90 }, harness.deps());

  assert.equal(harness.lastTimeoutMs, 60_000, "a command is never allowed past 60 seconds");
});

test("a spent AI allowance pauses the computer before any machine starts", async () => {
  const harness = await betaHarness();
  const deps = {
    ...harness.deps(),
    aiAllowance: async () => ({ allowed: false, scope: "user" as const, resetAt: Date.parse("2026-09-11T00:00:00.000Z") }),
  };

  await assert.rejects(
    runAgentComputerCommand(harness.db, "alice", { command: "echo hi" }, deps),
    (error: unknown) => {
      assert.ok(error instanceof AgentLimitError);
      assert.equal(error.code, "ai_allowance");
      assert.equal(error.httpStatus, 429);
      assert.match(error.message, /AI allowance/);
      assert.match(error.message, /00:00 UTC/);
      return true;
    }
  );
  assert.equal(harness.opens, 0);
  assert.deepEqual(harness.reservations(), []);
});

test("past computer use no longer limits a free account: there is no monthly computer time", async () => {
  const harness = await betaHarness();
  await harness.db
    .collection(COLLECTIONS.WORK_AGENT_USAGE)
    .doc(agentUsageDocumentId("alice", "2026-09"))
    .set({
      user_id: "alice",
      month: "2026-09",
      used: { background_run: 0, browser_seconds: 0, coding_seconds: 50_000 },
      reserved_cents: 0,
      created_at: "2026-09-01T00:00:00.000Z",
      updated_at: "2026-09-01T00:00:00.000Z",
    });
  harness.commandTakes = 5;

  const result = await runAgentComputerCommand(
    harness.db,
    "alice",
    { command: "echo hi", timeoutSeconds: 30 },
    harness.deps()
  );

  assert.equal(result.exitCode, 0);
  assert.equal(result.secondsRemaining, null, "computer use follows the AI allowance");
  assert.equal(harness.lastTimeoutMs, 30_000, "the per-command limit still applies");
});

test("a machine that cannot start is refunded and reported plainly", async () => {
  const harness = await betaHarness();
  harness.openError = new Error("provider outage");

  await assert.rejects(
    runAgentComputerCommand(harness.db, "alice", { command: "echo hi" }, harness.deps()),
    (error: unknown) => {
      assert.ok(error instanceof AgentLimitError);
      assert.equal(error.code, "computer_unavailable");
      assert.match(error.message, /Nothing was charged/);
      return true;
    }
  );

  assert.equal(harness.usedSeconds("alice"), 0);
  assert.deepEqual(harness.reservations().map((entry) => entry.status), ["released"]);
  assert.equal(harness.lease("alice"), undefined);
});

test("a command that outlives its timeout is reported as timed out and still charged", async () => {
  const harness = await betaHarness();
  harness.runError = new Error("command exceeded timeout");
  harness.commandTakes = 30;

  const result = await runAgentComputerCommand(harness.db, "alice", { command: "sleep 999" }, harness.deps());

  assert.equal(result.timedOut, true);
  assert.equal(result.exitCode, null);
  assert.match(result.stderr, /did not finish within 30 seconds/);
  assert.equal(harness.stops, 1);
  assert.ok(harness.usedSeconds("alice") >= 30);
});

test("work that throws still stops the machine, charges the time used, and frees the lease", async () => {
  const harness = await betaHarness();

  await assert.rejects(
    withAgentComputer(harness.db, "alice", {}, async () => {
      throw new Error("tool blew up");
    }, harness.deps()),
    /tool blew up/
  );

  assert.equal(harness.stops, 1);
  assert.deepEqual(harness.reservations().map((entry) => entry.status), ["committed"]);
  assert.equal(harness.lease("alice"), undefined);
});

test("a second call while the computer is busy is turned away without a charge", async () => {
  const harness = await betaHarness();
  let secondError: unknown = null;
  harness.onRun = async () => {
    harness.onRun = null;
    try {
      await runAgentComputerCommand(harness.db, "alice", { command: "echo second" }, harness.deps());
    } catch (error) {
      secondError = error;
    }
  };

  await runAgentComputerCommand(harness.db, "alice", { command: "echo first" }, harness.deps());

  assert.ok(secondError instanceof AgentLimitError);
  assert.equal((secondError as AgentLimitError).code, "computer_busy");
  assert.equal(harness.opens, 1, "only the first call reached a machine");
  assert.equal(harness.reservations().length, 1, "the busy call reserved nothing");

  // Once the first call is done the computer is free again.
  await runAgentComputerCommand(harness.db, "alice", { command: "echo third" }, harness.deps());
  assert.equal(harness.opens, 2);
});

test("an expired lease from a crashed call does not lock the computer forever", async () => {
  const harness = await betaHarness();
  await harness.db.collection(COLLECTIONS.WORK_AGENT_COMPUTER_LEASES).doc("alice").set({
    user_id: "alice",
    session_id: "crashed",
    created_at: new Date(START - 600_000).toISOString(),
    expires_at: new Date(START - 300_000).toISOString(),
  });

  const result = await runAgentComputerCommand(harness.db, "alice", { command: "echo hi" }, harness.deps());

  assert.equal(result.exitCode, 0);
});

test("the platform ceiling stops computer time for everyone", async () => {
  const harness = await betaHarness();
  await harness.db.collection(COLLECTIONS.WORK_PLATFORM_USAGE).doc("2026-09").set({
    month: "2026-09",
    reserved_cents: 10_000,
    reservation_count: 500,
    updated_at: "2026-09-10T00:00:00.000Z",
  });

  await assert.rejects(
    runAgentComputerCommand(harness.db, "alice", { command: "echo hi" }, harness.deps()),
    assertLimit("platform_ceiling")
  );

  assert.equal(harness.opens, 0);
  assert.equal(harness.lease("alice"), undefined, "the lease is freed when the reservation is refused");
});

test("a paying account is not limited by past computer time either", async () => {
  const harness = new Harness();
  await seedPaidAccounts(harness.db, "bob");
  await harness.db
    .collection(COLLECTIONS.WORK_AGENT_USAGE)
    .doc(agentUsageDocumentId("bob", "2026-09"))
    .set({
      user_id: "bob",
      month: "2026-09",
      used: { background_run: 0, browser_seconds: 0, coding_seconds: 2_400 },
      reserved_cents: 0,
      created_at: "2026-09-01T00:00:00.000Z",
      updated_at: "2026-09-01T00:00:00.000Z",
    });

  const result = await runAgentComputerCommand(harness.db, "bob", { command: "echo hi" }, harness.deps());

  assert.equal(result.exitCode, 0);
  assert.equal(result.secondsRemaining, null);
});

test("output is truncated to a bounded size", async () => {
  const harness = await betaHarness();
  harness.runResult = { exitCode: 0, stdout: "x".repeat(50_000), stderr: "" };

  const result = await runAgentComputerCommand(harness.db, "alice", { command: "yes | head -c 50000" }, harness.deps());

  assert.ok(result.stdout.length < 20_100);
  assert.match(result.stdout, /\[output truncated\]$/);
});

test("empty and oversized commands are rejected before any reservation", async () => {
  const harness = await betaHarness();

  await assert.rejects(runAgentComputerCommand(harness.db, "alice", { command: "   " }, harness.deps()), /command is required/i);
  await assert.rejects(
    runAgentComputerCommand(harness.db, "alice", { command: "x".repeat(8_001) }, harness.deps()),
    /limited to 8000/
  );
  assert.deepEqual(harness.reservations(), []);
});

test("files are written, read back, and listed inside the workspace", async () => {
  const harness = await betaHarness();

  const written = await writeAgentComputerFile(
    harness.db,
    "alice",
    { path: "notes/todo.txt", content: "buy milk" },
    harness.deps()
  );
  const read = await readAgentComputerFile(harness.db, "alice", { path: "notes/todo.txt" }, harness.deps());
  const missing = await readAgentComputerFile(harness.db, "alice", { path: "nope.txt" }, harness.deps());
  const listing = await listAgentComputerFiles(harness.db, "alice", {}, harness.deps());

  assert.equal(written.path, "/vercel/sandbox/notes/todo.txt");
  assert.equal(written.bytes, 8);
  assert.equal(read.found, true);
  assert.equal(read.found && read.content, "buy milk");
  assert.equal(missing.found, false);
  assert.equal(listing.path, "/vercel/sandbox");
  assert.deepEqual(listing.entries, [{ name: "a.txt", type: "file", sizeBytes: 3 }]);
  assert.equal(harness.stops, 4, "every call stops the machine");
});

test("a path that escapes the workspace is refused before any machine or charge", async () => {
  const harness = await betaHarness();

  for (const path of ["../etc/passwd", "/etc/passwd", "a/../../b", "C:\\Windows\\win.ini", "x\u0000y"]) {
    await assert.rejects(
      writeAgentComputerFile(harness.db, "alice", { path, content: "x" }, harness.deps()),
      Error,
      path
    );
    await assert.rejects(readAgentComputerFile(harness.db, "alice", { path }, harness.deps()), Error, path);
  }

  assert.equal(harness.opens, 0);
  assert.deepEqual(harness.reservations(), []);
});

test("an oversized file is refused before any machine or charge", async () => {
  const harness = await betaHarness();

  await assert.rejects(
    writeAgentComputerFile(
      harness.db,
      "alice",
      { path: "big.bin", content: "x".repeat(2 * 1024 * 1024 + 1) },
      harness.deps()
    ),
    /limited to 2 MB/
  );
  assert.equal(harness.opens, 0);
});

test("two users' computers are separate: one user's lease and time never touch another's", async () => {
  const harness = await betaHarness("alice");
  await seedBetaInvites(harness.db, "bob");

  await runAgentComputerCommand(harness.db, "alice", { command: "echo a" }, harness.deps());
  await runAgentComputerCommand(harness.db, "bob", { command: "echo b" }, harness.deps());

  assert.ok(harness.usedSeconds("alice") > 0);
  assert.ok(harness.usedSeconds("bob") > 0);
  assert.equal(harness.reservations().length, 2);
});

test("resetting deletes the computer and clears any lease, even with no allowance left", async () => {
  const harness = await betaHarness();
  await harness.db.collection(COLLECTIONS.WORK_AGENT_COMPUTER_LEASES).doc("alice").set({
    user_id: "alice",
    session_id: "x",
    expires_at: new Date(START + 60_000).toISOString(),
  });

  const result = await resetAgentComputer(harness.db, "alice", harness.deps());

  assert.deepEqual(result, { deleted: true });
  assert.deepEqual(harness.destroyed, ["alice"]);
  assert.equal(harness.lease("alice"), undefined);
});

test("resetting when the cloud computer is off does not call the provider", async () => {
  const harness = await betaHarness();

  const result = await resetAgentComputer(harness.db, "alice", harness.deps({}));

  assert.deepEqual(result, { deleted: false });
  assert.deepEqual(harness.destroyed, []);
});

test("every account's agents share one machine, paid or not", async () => {
  const harness = new Harness();
  await seedPaidAccounts(harness.db, "payer");
  await seedBetaInvites(harness.db, "alice");
  const owners: Array<{ userId: string; agentId?: string | null }> = [];
  const baseOpen = harness.driver.open;
  harness.driver = {
    ...harness.driver,
    open: async (input) => {
      owners.push({ userId: input.userId, agentId: input.agentId ?? null });
      return baseOpen(input);
    },
  };

  await runAgentComputerCommand(harness.db, "payer", { command: "echo" }, harness.deps());
  await runAgentComputerCommand(harness.db, "alice", { command: "echo" }, harness.deps());

  assert.deepEqual(owners, [
    { userId: "payer", agentId: null },
    { userId: "alice", agentId: null },
  ]);
  assert.equal(computerLeaseKey("payer", null), "payer", "the shared machine keeps its old key");
  assert.equal(computerNameFor({ userId: "payer" }), computerNameForUser("payer"));
});

test("a paid account runs one computer at a time, like every account", async () => {
  const harness = new Harness();
  await seedPaidAccounts(harness.db, "payer");
  // The old cap setting no longer raises anything.
  const env = { ...ENV, COMPUTER_CAP_PRO: "5" };
  const leases = harness.db.collection(COLLECTIONS.WORK_AGENT_COMPUTER_LEASES);
  await leases
    .doc(computerLeaseKey("payer", null, "desktop"))
    .set({ user_id: "payer", expires_at: new Date(START + 10 * 60_000).toISOString() });

  await assert.rejects(
    runAgentComputerCommand(harness.db, "payer", { command: "echo" }, harness.deps(env)),
    (error: unknown) => {
      assert.ok(error instanceof AgentLimitError);
      assert.equal(error.code, "computer_busy");
      return true;
    }
  );
  assert.equal(harness.opens, 0);
});
