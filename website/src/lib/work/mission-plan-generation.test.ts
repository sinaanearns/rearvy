import assert from "node:assert/strict";
import test from "node:test";
import { asSchema } from "@ai-sdk/provider-utils";
import type { Firestore } from "firebase-admin/firestore";
import { getCollectionsOverview } from "@/lib/ai/tools/collections";
import { generateValidatedMissionPlan } from "./mission-plan-generation";
import { MissionPlanOutputSchema } from "./mission-plan";
import type { MissionToolEnvironment } from "./mission-tool-catalog";
import { normalizeWorkMissionCreateInput } from "./missions";

const NOW = "2026-10-04T10:00:00.000Z";
const mission = {
  id: "mission_1",
  ...normalizeWorkMissionCreateInput({
    title: "Review collections",
    objective: "Review sales and payment collections for the last thirty days.",
    objectiveMode: "adaptive",
    successMetrics: [],
    capabilityScope: { abilityIds: ["business-data"], toolNames: ["getCollectionsOverview"] },
  }, { userId: "owner", now: NOW }),
};
const context = {
  missionId: mission.id,
  contractVersion: mission.version,
  confirmedSkills: [],
  items: [],
  missingSourceIds: [],
};
const dates = { periodStart: "2026-09-04T10:00:00.000Z", periodEnd: NOW };
function proposal(parameters: unknown) {
  return {
    object: {
      summary: "Review the collections overview for the last thirty days.",
      assumptions: ["Use the last thirty days relative to the planning time."],
      confidenceScore: 0.9,
      actions: [{
        id: "collections",
        title: "Get collections overview (last 30 days)",
        rationale: "Read collection totals to answer the owner's sales question.",
        capabilityId: "business-data",
        toolName: "getCollectionsOverview",
        risk: "read",
        parameters,
        expectedOutcome: "A collections summary covering the requested date range.",
        verification: "action_receipt",
        evidenceIds: ["mission_contract"],
        estimatedModelCostCents: 1,
        externalSpendCents: 0,
      }],
      nextWakeMinutes: 60,
    },
    modelRoute: { providerId: "test", providerModel: "test-model" },
  };
}
async function environment(): Promise<Pick<MissionToolEnvironment, "catalog" | "nativeTools">> {
  const nativeTool = getCollectionsOverview({
    userId: "owner",
    // Input validation must never query Firestore or execute the tool.
    adminDb: new Proxy({} as Firestore, { get() { throw new Error("Tool executed during planning"); } }),
  });
  return {
    catalog: [{
      kind: "native",
      capabilityId: "business-data",
      toolName: "getCollectionsOverview",
      mcpServerId: null,
      operationName: null,
      description: nativeTool.description!,
      risk: "read",
      inputSchema: { ...(await asSchema(nativeTool.inputSchema).jsonSchema) },
    }],
    nativeTools: { getCollectionsOverview: nativeTool },
  };
}

test("empty collections inputs are rejected before saving, then corrected once without executing tools", async () => {
  const corrections: Array<string | null> = [];
  const plan = await generateValidatedMissionPlan(mission, context, await environment(), {
    planId: "plan_1",
    now: NOW,
    generate: async (correction) => {
      corrections.push(correction);
      return proposal(correction ? dates : {});
    },
  });
  assert.equal(corrections.length, 2);
  assert.equal(corrections[0], null);
  assert.match(corrections[1]!, /invalid inputs.*getCollectionsOverview/);
  assert.match(corrections[1]!, /periodStart, periodEnd/);
  assert.deepEqual(plan.actions[0].parameters, dates);
  assert.equal(plan.status, "awaiting_approval");
});

test("invalid date types get one correction attempt and never produce a persisted plan", async () => {
  let calls = 0;
  await assert.rejects(generateValidatedMissionPlan(mission, context, await environment(), {
    planId: "plan_1",
    generate: async (correction) => {
      calls += 1;
      if (correction) assert.ok(!correction.includes("PRIVATE_VALUE"));
      return proposal({ periodStart: { secret: "PRIVATE_VALUE" }, periodEnd: NOW });
    },
  }), /invalid inputs/);
  assert.equal(calls, 2);
});

test("malformed parameter JSON is corrected rather than normalized to empty inputs", async () => {
  const plan = await generateValidatedMissionPlan(mission, context, await environment(), {
    planId: "plan_1",
    generate: async (correction) => proposal(correction ? JSON.stringify(dates) : "{broken"),
  });
  assert.deepEqual(plan.actions[0].parameters, dates);
});

test("valid native inputs do not spend a correction call", async () => {
  let calls = 0;
  await generateValidatedMissionPlan(mission, context, await environment(), {
    planId: "plan_1",
    generate: async () => { calls += 1; return proposal(dates); },
  });
  assert.equal(calls, 1);
});

test("provider failures use existing router handling and are not retried by plan validation", async () => {
  let calls = 0;
  await assert.rejects(generateValidatedMissionPlan(mission, context, await environment(), {
    planId: "plan_1",
    generate: async () => { calls += 1; throw new Error("Provider unavailable"); },
  }), /Provider unavailable/);
  assert.equal(calls, 1);
});

test("a correction cannot widen the approved tool scope", async () => {
  await assert.rejects(generateValidatedMissionPlan(mission, context, await environment(), {
    planId: "plan_1",
    generate: async (correction) => {
      const result = proposal(correction ? dates : {});
      if (correction) result.object.actions[0].toolName = "getRevenue";
      return result;
    },
  }), /outside the mission capability scope/);
});

test("the provider schema requires parameters and can represent JSON-encoded objects", async () => {
  const schema = await asSchema(MissionPlanOutputSchema).jsonSchema;
  const actionSchema = (schema.properties!.actions as { items: { required: string[]; properties: Record<string, unknown> } }).items;
  assert.ok(actionSchema.required.includes("parameters"));
  assert.ok(actionSchema.properties.parameters);
});
