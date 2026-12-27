import assert from "node:assert/strict";
import test, { after, before } from "node:test";

import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import {
  AGENT_BETA_ALLOWANCE,
  getAgentPlatformConfig,
  type AgentPlatformConfig,
} from "./agent-config";
import { seedPaidAccounts } from "./agent-test-support";
import {
  agentUsageDocumentId,
  reserveAgentUsage,
  settleAgentUsage,
} from "./agent-usage-ledger";
import { claimMissionCycle } from "../mission-scheduler";
import { normalizeMissionPlanProposal } from "../mission-plan";
import { getMissionPlanDocumentId } from "../mission-plan-store";
import { normalizeWorkMissionCreateInput } from "../missions";

/**
 * The ledger's guarantees against the real Firestore emulator, whose
 * transactions genuinely conflict and retry. Run with `npm run test:agent-ledger`
 * from the repository root, which starts the emulator and sets
 * FIRESTORE_EMULATOR_HOST; it is skipped, never faked, when that is missing.
 */
const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
const skip = emulatorHost ? false : "FIRESTORE_EMULATOR_HOST is not set.";
const NOW = "2026-09-10T12:00:00.000Z";

let db: Firestore;
let runId = 0;

before(() => {
  if (!emulatorHost) return;
  const app =
    getApps().find((candidate) => candidate.name === "agent-ledger-test") ??
    initializeApp({ projectId: "rearvy-agent-ledger-test" }, "agent-ledger-test");
  db = getFirestore(app);
});

after(async () => {
  if (db) await db.terminate().catch(() => undefined);
});

/** A user id no earlier test in this run has used, so tests do not share state. */
function freshUser(label: string) {
  runId += 1;
  return `${label}_${Date.now().toString(36)}_${runId}`;
}

function request(
  userId: string,
  key: string,
  config?: AgentPlatformConfig,
  overrides: Record<string, unknown> = {}
) {
  return {
    userId,
    key,
    kind: "background_run" as const,
    units: 1,
    allowance: AGENT_BETA_ALLOWANCE,
    subject: { kind: "cycle" as const, id: key },
    now: NOW,
    config,
    ...overrides,
  };
}

async function userUsed(userId: string) {
  const snapshot = await db
    .collection(COLLECTIONS.WORK_AGENT_USAGE)
    .doc(agentUsageDocumentId(userId, "2026-09"))
    .get();
  return (snapshot.data()?.used?.background_run as number | undefined) ?? 0;
}

async function grantedReservationCount(userId: string) {
  const snapshot = await db
    .collection(COLLECTIONS.WORK_AGENT_USAGE_RESERVATIONS)
    .where("user_id", "==", userId)
    .get();
  return snapshot.size;
}

test("twenty-five concurrent reservations never exceed a ten-run allowance", { skip }, async () => {
  const userId = freshUser("race");
  const allowance = { ...AGENT_BETA_ALLOWANCE, backgroundRuns: 10 };
  const attempt = (index: number) =>
    reserveAgentUsage(db, request(userId, `cycle:${index}`, undefined, { allowance }));

  const results = await Promise.allSettled(
    Array.from({ length: 25 }, (_, index) => attempt(index))
  );
  const granted = results.filter(
    (result) => result.status === "fulfilled" && result.value.status === "granted"
  ).length;
  const denied = results.filter(
    (result) => result.status === "fulfilled" && result.value.status === "denied"
  ).length;
  const contended = results.filter((result) => result.status === "rejected").length;

  assert.ok(granted <= 10, `granted ${granted}`);
  assert.equal(await userUsed(userId), granted, "the counter equals what was granted");
  assert.equal(await grantedReservationCount(userId), granted);
  assert.equal(granted + denied + contended, 25);

  // Whatever contention aborted, retrying the leftovers fills the allowance to
  // exactly ten and no further.
  for (let index = 0; index < 25; index += 1) {
    await attempt(index).catch(() => undefined);
  }
  assert.equal(await userUsed(userId), 10);
  assert.equal(await grantedReservationCount(userId), 10);
});

test("forty deliveries of one key charge exactly once", { skip }, async () => {
  const userId = freshUser("dupe");

  await Promise.allSettled(
    Array.from({ length: 40 }, () => reserveAgentUsage(db, request(userId, "cycle:same")))
  );

  assert.equal(await userUsed(userId), 1);
  assert.equal(await grantedReservationCount(userId), 1);
});

test("many users racing for a small shared ceiling cannot overspend it", { skip }, async () => {
  // A private ceiling of 200 cents (ten 20-cent runs) in a month no other test
  // touches, so the platform document starts empty.
  const config: AgentPlatformConfig = {
    ...getAgentPlatformConfig({}),
    ceilingCents: 200,
  };
  const month = "2031-03";
  const users = Array.from({ length: 30 }, () => freshUser("ceiling"));

  const results = await Promise.allSettled(
    users.map((userId) =>
      reserveAgentUsage(db, request(userId, "cycle:1", config, { now: `${month}-15T10:00:00.000Z` }))
    )
  );
  const granted = results.filter(
    (result) => result.status === "fulfilled" && result.value.status === "granted"
  ).length;
  const platform = (await db.collection(COLLECTIONS.WORK_PLATFORM_USAGE).doc(month).get()).data();

  assert.ok(granted <= 10, `granted ${granted} runs against a ten-run ceiling`);
  assert.equal(platform?.reserved_cents, granted * 20);
  assert.ok((platform?.reserved_cents as number) <= 200);
});

test("a refund frees exactly what was reserved, once, under concurrent release", { skip }, async () => {
  const userId = freshUser("refund");
  await reserveAgentUsage(db, request(userId, "cycle:r"));

  const settled = await Promise.allSettled(
    Array.from({ length: 20 }, () =>
      settleAgentUsage(db, { userId, key: "cycle:r", outcome: "release", now: NOW })
    )
  );

  assert.ok(settled.some((result) => result.status === "fulfilled"));
  assert.equal(await userUsed(userId), 0);
  const commit = await settleAgentUsage(db, { userId, key: "cycle:r", outcome: "commit", now: NOW });
  assert.equal(commit.status, "refused");
});

test("ten workers racing to claim one paid mission produce exactly one cycle", { skip }, async () => {
  const userId = freshUser("claim");
  await seedPaidAccounts(db, userId);
  const missionId = `mission_${userId}`;
  const mission = {
    id: missionId,
    ...normalizeWorkMissionCreateInput(
      {
        title: "Opportunity scout",
        objective: "Find legitimate public consulting opportunities using bounded web research.",
        successMetrics: [
          { id: "o", label: "Leads", target: 5, unit: "leads", verification: "artifact" },
        ],
        capabilityScope: { abilityIds: ["web-research"], toolNames: ["searchWeb"] },
        schedule: { mode: "interval", intervalMinutes: 60, timezone: "UTC" },
      },
      { userId, now: NOW }
    ),
    status: "active" as const,
    approved_plan_version: 1,
    next_wake_at: "2026-09-10T12:01:00.000Z",
  };
  const plan = {
    ...normalizeMissionPlanProposal(
      mission,
      { missionId, contractVersion: 1, confirmedSkills: [], items: [], missingSourceIds: [] },
      {
        summary: "Search public sources.",
        assumptions: ["Public only."],
        confidenceScore: 0.8,
        actions: [
          {
            id: "search",
            title: "Search",
            rationale: "Find listings.",
            capabilityId: "web-research",
            toolName: "searchWeb",
            risk: "read",
            parameters: { query: "consulting", searchType: "general", limit: 5 },
            expectedOutcome: "A shortlist.",
            verification: "artifact",
            evidenceIds: ["mission_contract"],
            estimatedModelCostCents: 1,
            externalSpendCents: 0,
          },
        ],
        nextWakeMinutes: 60,
      },
      { planId: getMissionPlanDocumentId(missionId, 1), now: NOW }
    ),
    status: "approved" as const,
    approved_at: NOW,
    approved_by_user_id: userId,
  };
  const { id: _missionId, ...missionDocument } = mission;
  const { id: planId, ...planDocument } = plan;
  await db.collection(COLLECTIONS.WORK_MISSIONS).doc(missionId).set(missionDocument);
  await db.collection(COLLECTIONS.WORK_MISSION_CYCLES).doc(planId).set(planDocument);

  const results = await Promise.allSettled(
    Array.from({ length: 10 }, () =>
      claimMissionCycle(db, missionId, { trigger: "schedule", now: "2026-09-10T12:05:00.000Z" })
    )
  );
  const claims = results.filter(
    (result) => result.status === "fulfilled" && result.value !== null
  );

  assert.equal(claims.length, 1, "exactly one worker holds the lease");
  assert.equal(await userUsed(userId), 0, "paid work does not use the sponsored allowance");
  assert.equal(await grantedReservationCount(userId), 0);
  const cycles = await db
    .collection(COLLECTIONS.WORK_MISSION_CYCLES)
    .where("mission_id", "==", missionId)
    .get();
  assert.equal(
    cycles.docs.filter((document) => document.data().cycle_type === "execution").length,
    1
  );
});
