import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS, type WorkMission } from "@/lib/firebase/schema";
import { AGENT_MAX_OPEN_TASKS } from "./agent-config";
import { AgentLimitError } from "./agent-errors";
import { InMemoryFirestore } from "./in-memory-firestore";
import { seedBetaInvites, seedPaidAccounts } from "./agent-test-support";
import { agentUsageDocumentId } from "./agent-usage-ledger";
import { normalizeMissionPlanProposal } from "../mission-plan";
import {
  createMissionPlanProposal,
  getMissionPlanDocumentId,
  reviewMissionPlan,
} from "../mission-plan-store";
import { runMissionCycle } from "../mission-runtime";
import {
  claimMissionCycle,
  queueManualMissionCycle,
} from "../mission-scheduler";
import {
  controlWorkMission,
  createWorkMission,
  provisionApprovedWorkMission,
} from "../mission-store";
import { normalizeWorkMissionCreateInput } from "../missions";

const NOW = "2026-09-10T12:00:00.000Z";
const CLAIM_AT = "2026-09-10T12:05:00.000Z";

type UsageCounters = Record<string, number>;

function usage(fake: InMemoryFirestore, userId: string, month = "2026-09") {
  const document = fake.read(
    COLLECTIONS.WORK_AGENT_USAGE,
    agentUsageDocumentId(userId, month)
  );
  return {
    used: (document?.used as UsageCounters | undefined) ?? {},
    document,
  };
}

function reservations(fake: InMemoryFirestore) {
  return Object.values(
    fake.all(COLLECTIONS.WORK_AGENT_USAGE_RESERVATIONS)
  ) as Array<{ status: string; key: string; user_id: string }>;
}

function buildMission(
  userId: string,
  id: string,
  options: { interval?: number | null; status?: WorkMission["status"] } = {}
): WorkMission {
  const interval = options.interval === undefined ? 60 : options.interval;
  return {
    id,
    ...normalizeWorkMissionCreateInput(
      {
        title: `Task ${id}`,
        objective:
          "Find legitimate public consulting opportunities using bounded web research.",
        successMetrics: [
          {
            id: "opportunities",
            label: "Qualified opportunities",
            target: 5,
            unit: "opportunities",
            verification: "artifact",
          },
        ],
        capabilityScope: { abilityIds: ["web-research"], toolNames: ["searchWeb"] },
        schedule:
          interval === null
            ? { mode: "manual" }
            : { mode: "interval", intervalMinutes: interval, timezone: "UTC" },
      },
      { userId, now: NOW }
    ),
    status: options.status ?? "active",
    approved_plan_version: 1,
    next_wake_at: interval === null ? null : "2026-09-10T12:01:00.000Z",
  };
}

function approvedPlanFor(mission: WorkMission) {
  const plan = normalizeMissionPlanProposal(
    mission,
    {
      missionId: mission.id,
      contractVersion: 1,
      confirmedSkills: [],
      items: [],
      missingSourceIds: [],
    },
    {
      summary: "Search a bounded set of public sources for relevant opportunities.",
      assumptions: ["Public research only."],
      confidenceScore: 0.8,
      actions: [
        {
          id: "search_opportunities",
          title: "Search opportunities",
          rationale: "Find relevant public opportunity listings and requests.",
          capabilityId: "web-research",
          toolName: "searchWeb",
          risk: "read",
          parameters: { query: "consulting opportunities", searchType: "general", limit: 5 },
          expectedOutcome: "A sourced shortlist of public opportunities.",
          verification: "artifact",
          evidenceIds: ["mission_contract"],
          estimatedModelCostCents: 1,
          externalSpendCents: 0,
        },
      ],
      nextWakeMinutes: 60,
    },
    { planId: getMissionPlanDocumentId(mission.id, 1), now: NOW }
  );
  return {
    ...plan,
    status: "approved" as const,
    approved_at: NOW,
    approved_by_user_id: mission.user_id,
  };
}

async function seedMission(
  fake: InMemoryFirestore,
  userId: string,
  id: string,
  options: { interval?: number | null; status?: WorkMission["status"] } = {}
) {
  const mission = buildMission(userId, id, options);
  const plan = approvedPlanFor(mission);
  const { id: _missionId, ...missionDocument } = mission;
  const { id: _planId, ...planDocument } = plan;
  await fake.collection(COLLECTIONS.WORK_MISSIONS).doc(id).set(missionDocument);
  await fake.collection(COLLECTIONS.WORK_MISSION_CYCLES).doc(plan.id).set(planDocument);
  return mission;
}

async function setUsage(
  fake: InMemoryFirestore,
  userId: string,
  used: Partial<UsageCounters>,
  month = "2026-09"
) {
  await fake
    .collection(COLLECTIONS.WORK_AGENT_USAGE)
    .doc(agentUsageDocumentId(userId, month))
    .set({
      user_id: userId,
      month,
      used: { background_run: 0, browser_seconds: 0, coding_seconds: 0, ...used },
      reserved_cents: 0,
      created_at: NOW,
      updated_at: NOW,
    });
}

type SearchStub = NonNullable<Parameters<typeof runMissionCycle>[1]["search"]>;

const searchStub: SearchStub = async (query, limit, searchType) => ({
  ok: true as const,
  message: "Found one result.",
  query,
  effectiveQuery: query,
  searchType,
  searchedAt: CLAIM_AT,
  results: [
    { title: "Opportunity", url: "https://example.com/a", snippet: "Request", source: "example.com", rank: 1 },
  ].slice(0, limit),
});

test("paying accounts are not metered against the sponsored allowance", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "bob");
  await seedMission(fake, "bob", "b1");

  assert.ok(await claimMissionCycle(db, "b1", { trigger: "schedule", now: CLAIM_AT }));

  assert.deepEqual(fake.all(COLLECTIONS.WORK_AGENT_USAGE), {});
  assert.deepEqual(fake.all(COLLECTIONS.WORK_PLATFORM_USAGE), {});
});

test("an agent cannot accumulate unlimited unfinished tasks; finished ones do not count", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await seedBetaInvites(db, "alice");
  const input = {
    title: "Opportunity scout",
    objective: "Find legitimate public consulting opportunities using bounded web research.",
    successMetrics: [{ id: "m", label: "Leads", target: 3, unit: "leads", verification: "artifact" }],
  };
  for (let index = 0; index < AGENT_MAX_OPEN_TASKS; index += 1) {
    await createWorkMission(db, "alice", input, { now: NOW });
  }

  await assert.rejects(
    createWorkMission(db, "alice", input, { now: NOW }),
    (error: unknown) => error instanceof AgentLimitError && error.code === "task_limit"
  );

  const [firstId] = Object.keys(fake.all(COLLECTIONS.WORK_MISSIONS));
  await fake.collection(COLLECTIONS.WORK_MISSIONS).doc(firstId).set({ status: "completed" }, { merge: true });
  await createWorkMission(db, "alice", input, { now: NOW });
});

test("a task cannot be provisioned into another user's agent", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await seedBetaInvites(db, "alice", "mallory");
  const mission = buildMission("alice", "victim", { interval: 60 });

  await assert.rejects(
    provisionApprovedWorkMission(db, "mallory", { mission, plan: approvedPlanFor(mission) }, { now: NOW }),
    /own owner/
  );
  assert.deepEqual(fake.all(COLLECTIONS.WORK_MISSIONS), {});
});
