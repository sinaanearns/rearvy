import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "../in-memory-firestore";
import { seedBetaInvites } from "../agent-test-support";
import {
  chooseComputer,
  getAgentComputerStatus,
  getLocalComputerStatus,
  LOCAL_ONLINE_WINDOW_MS,
  type CloudComputerStatus,
  type LocalComputerStatus,
} from "./computer-router";
import { computerNameForUser, parseFindListing } from "./computer-driver";
import { ComputerPathError, resolveComputerPath } from "./computer-paths";

const CLOUD_OK: CloudComputerStatus = {
  available: true,
  reason: null,
  metered: true,
  secondsRemaining: 500,
  resetsAt: "2026-10-01T00:00:00.000Z",
};
const CLOUD_SPENT: CloudComputerStatus = { ...CLOUD_OK, secondsRemaining: 3 };
const CLOUD_OFF: CloudComputerStatus = {
  available: false,
  reason: "The cloud computer is not switched on yet.",
  metered: true,
  secondsRemaining: null,
  resetsAt: null,
};
const LOCAL_ONLINE: LocalComputerStatus = {
  paired: true,
  online: true,
  devices: [{ id: "pc1", name: "Sina's PC", lastSeenAt: "2026-09-10T11:59:00.000Z", online: true }],
};
const LOCAL_OFFLINE: LocalComputerStatus = {
  paired: true,
  online: false,
  devices: [{ id: "pc1", name: "Sina's PC", lastSeenAt: "2026-09-09T11:59:00.000Z", online: false }],
};
const LOCAL_NONE: LocalComputerStatus = { paired: false, online: false, devices: [] };

test("code runs in the cloud, even when the user's PC is online", () => {
  const choice = chooseComputer({ need: "code", cloud: CLOUD_OK, local: LOCAL_ONLINE });

  assert.equal(choice.target, "cloud");
});

test("the user's own files and apps go to their PC, which costs Rearvy nothing", () => {
  const choice = chooseComputer({ need: "files_and_apps", cloud: CLOUD_OK, local: LOCAL_ONLINE });

  assert.equal(choice.target, "local");
  assert.equal(choice.target === "local" && choice.deviceId, "pc1");
});

test("the cloud computer cannot see the user's files, so it is never offered for them", () => {
  const choice = chooseComputer({ need: "files_and_apps", cloud: CLOUD_OK, local: LOCAL_OFFLINE });

  assert.equal(choice.target, "none");
  assert.match(choice.reason, /offline/);
  assert.equal(choice.target === "none" && choice.suggestion, null);

  const unpaired = chooseComputer({ need: "files_and_apps", cloud: CLOUD_OK, local: LOCAL_NONE });
  assert.match(unpaired.reason, /Install Rearvy Desktop/);
});

test("when cloud time runs out, the PC is offered as a suggestion and never used silently", () => {
  const choice = chooseComputer({ need: "code", cloud: CLOUD_SPENT, local: LOCAL_ONLINE });

  assert.equal(choice.target, "none", "code does not move onto the user's machine on its own");
  assert.match(choice.reason, /used up/);
  assert.deepEqual(choice.target === "none" && choice.suggestion, {
    target: "local",
    deviceId: "pc1",
    deviceName: "Sina's PC",
  });
});

test("an unavailable cloud computer explains why and offers nothing when no PC is online", () => {
  const choice = chooseComputer({ need: "code", cloud: CLOUD_OFF, local: LOCAL_OFFLINE });

  assert.equal(choice.target, "none");
  assert.equal(choice.reason, CLOUD_OFF.reason);
  assert.equal(choice.target === "none" && choice.suggestion, null);
});

test("an unclassified task defaults to the safe, isolated computer", () => {
  assert.equal(chooseComputer({ need: "unknown", cloud: CLOUD_OK, local: LOCAL_ONLINE }).target, "cloud");
});

test("a paired PC counts as online only while its heartbeat is recent", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  const now = Date.parse("2026-09-10T12:00:00.000Z");
  const device = (id: string, seenMsAgo: number, extra: Record<string, unknown> = {}) =>
    db.collection(COLLECTIONS.WORK_PAIRED_DEVICES).doc(id).set({
      user_id: "alice",
      device_name: id,
      device_type: "desktop",
      status: "active",
      last_seen_at: new Date(now - seenMsAgo).toISOString(),
      capabilities: [],
      local_runtime: true,
      created_at: "2026-09-01T00:00:00.000Z",
      updated_at: "2026-09-01T00:00:00.000Z",
      ...extra,
    });
  await device("fresh", 30_000);
  await device("stale", LOCAL_ONLINE_WINDOW_MS + 60_000);
  await device("revoked", 1_000, { status: "revoked" });
  await device("browser-only", 1_000, { local_runtime: false });
  await db.collection(COLLECTIONS.WORK_PAIRED_DEVICES).doc("theirs").set({
    user_id: "mallory",
    device_name: "theirs",
    status: "active",
    last_seen_at: new Date(now).toISOString(),
    local_runtime: true,
  });

  const status = await getLocalComputerStatus(db, "alice", now);

  assert.deepEqual(
    status.devices.map((entry) => [entry.id, entry.online]).sort(),
    [
      ["fresh", true],
      ["stale", false],
    ]
  );
  assert.equal(status.online, true);
  assert.equal(status.paired, true);
});

test("the status combines cloud time left, the PC, and where each kind of work goes", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await seedBetaInvites(db, "alice");
  const now = Date.parse("2026-09-10T12:00:00.000Z");
  await db.collection(COLLECTIONS.WORK_PAIRED_DEVICES).doc("pc1").set({
    user_id: "alice",
    device_name: "Sina's PC",
    device_type: "desktop",
    status: "active",
    last_seen_at: new Date(now - 10_000).toISOString(),
    capabilities: [],
    local_runtime: true,
    created_at: "2026-09-01T00:00:00.000Z",
    updated_at: "2026-09-01T00:00:00.000Z",
  });

  const status = await getAgentComputerStatus(db, "alice", {
    env: { AGENT_COMPUTER_ENABLED: "1", VERCEL: "1" },
    nowMs: now,
  });

  assert.equal(status.cloud.available, true);
  assert.equal(status.cloud.secondsRemaining, null, "computer use follows the AI allowance");
  assert.equal(status.cloud.resetsAt, null, "nothing to reset while the AI allowance lasts");
  assert.equal(status.local.online, true);
  assert.equal(status.choices.code.target, "cloud");
  assert.equal(status.choices.files_and_apps.target, "local");
});

test("an account that is not invited to agent work is not told it needs an invite to get a computer", async () => {
  const fake = new InMemoryFirestore();

  const status = await getAgentComputerStatus(fake.asFirestore(), "mallory", {
    env: { AGENT_COMPUTER_ENABLED: "1", VERCEL: "1" },
  });

  assert.doesNotMatch(status.cloud.reason ?? "", /invite-only/);
  assert.equal(status.access.computer, "single");
  assert.equal(status.access.cap, 1);
});

test("a disabled cloud computer is reported as such, with the PC still described", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await seedBetaInvites(db, "alice");

  const status = await getAgentComputerStatus(db, "alice", { env: {} });

  assert.equal(status.cloud.available, false);
  assert.match(status.cloud.reason ?? "", /not switched on/);
  assert.equal(status.local.paired, false);
});

test("workspace paths stay inside the workspace", () => {
  assert.equal(resolveComputerPath("a.txt"), "/vercel/sandbox/a.txt");
  assert.equal(resolveComputerPath("./src//app.py"), "/vercel/sandbox/src/app.py");
  assert.equal(resolveComputerPath("/vercel/sandbox/data/out.csv"), "/vercel/sandbox/data/out.csv");
  assert.equal(resolveComputerPath("."), "/vercel/sandbox");
  for (const bad of [
    "",
    "   ",
    "../x",
    "a/../../x",
    "..",
    "/etc/passwd",
    "/vercel/sandboxevil/x",
    "/vercel/sandbox/../etc",
    "C:\\x",
    "a\\b",
    "a\u0000b",
    "x".repeat(501),
  ]) {
    assert.throws(() => resolveComputerPath(bad), ComputerPathError, JSON.stringify(bad));
  }
});

test("machine names are stable per user, distinct between users, and do not reveal the uid", () => {
  const alice = computerNameForUser("alice");

  assert.equal(alice, computerNameForUser("alice"));
  assert.notEqual(alice, computerNameForUser("bob"));
  assert.match(alice, /^rearvy-agent-[a-f0-9]{32}$/);
  assert.ok(!alice.includes("alice"));
});

test("a directory listing is parsed defensively and sorted", () => {
  const entries = parseFindListing(
    ["f\t12\tb.txt", "d\t4096\tsrc", "garbage line", "f\tNaN\tweird.bin", "x\t1\tsocket", "f\t5\ta name with\ttab.txt", ""].join("\n")
  );

  assert.deepEqual(entries, [
    { name: "a name with\ttab.txt", type: "file", sizeBytes: 5 },
    { name: "b.txt", type: "file", sizeBytes: 12 },
    { name: "src", type: "directory", sizeBytes: null },
    { name: "weird.bin", type: "file", sizeBytes: null },
  ]);
});

test("a spent AI allowance pauses the cloud computer and offers the PC instead", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await seedBetaInvites(db, "alice");

  const status = await getAgentComputerStatus(db, "alice", {
    env: { AGENT_COMPUTER_ENABLED: "1", VERCEL: "1" },
    aiAllowance: async () => ({ allowed: false, scope: "user", resetAt: Date.parse("2026-10-09T00:00:00.000Z") }),
  });

  assert.equal(status.cloud.available, false);
  assert.match(status.cloud.reason ?? "", /AI allowance/);
  assert.equal(status.cloud.resetsAt, "2026-10-09T00:00:00.000Z");
  assert.equal(status.choices.code.target, "none");
});
