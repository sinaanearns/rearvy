import assert from "node:assert/strict";
import test from "node:test";

import { buildAssistantAlertHref } from "@/lib/assistant-alerts";
import { createAssistantAlertRecord } from "@/lib/assistant-alerts-store";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "./in-memory-firestore";
import { notifyAgentCycle } from "./agent-notifications";
import { normalizeWorkMissionCreateInput } from "../missions";
import { normalizeMissionCycle } from "../mission-runtime-contracts";

test("a retried work update creates one alert and one push attempt", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  let pushes = 0;
  const input = {
    db,
    userId: "owner",
    title: "Rearvy: Research leads",
    summary: "Completed 2 actions.",
    messageText: "Completed 2 actions.",
    severity: "success" as const,
    source: "work-agent",
    idempotencyKey: "cycle-1:completed",
    deliverPush: async () => { pushes += 1; },
  };
  const first = await createAssistantAlertRecord(input);
  const duplicate = await createAssistantAlertRecord(input);
  assert.ok(first);
  assert.equal(duplicate, null);
  assert.equal(pushes, 1);
  assert.equal(fake.entries(COLLECTIONS.ASSISTANT_ALERTS).length, 1);
  assert.equal(buildAssistantAlertHref(first), "/work/autonomous");
});

test("Maria sanitizes legacy validation errors before truncating an owner-scoped task alert", async () => {
  const fake = new InMemoryFirestore();
  const now = "2026-10-04T10:00:00.000Z";
  const mission = {
    id: "investor_mission",
    ...normalizeWorkMissionCreateInput({
      title: "Find investors for Rearvy",
      objective: "Research suitable investors for Rearvy with public source evidence.",
      objectiveMode: "adaptive",
      successMetrics: [],
    }, { userId: "owner", tenantId: "company", now }),
  };
  const rawSummary = 'I couldn\'t finish Get collections overview: Tool input validation failed: Type validation failed: Value: {}. Error message: [{"expected":"string","code":"invalid_type","path":["periodStart"]}]';
  const cycle = normalizeMissionCycle("cycle_1", {
    user_id: "owner", tenant_id: "company", mission_id: mission.id,
    contract_version: 1, plan_id: "plan_1", cycle_type: "execution",
    trigger: "manual", worker_id: "worker_1", user_slot_id: "slot_1",
    status: "failed", action_ids: [], receipt_ids: [], artifact_id: null,
    summary: rawSummary, error: null, lease_expires_at: now,
    agent_event_id: null, created_at: now, updated_at: now,
    started_at: now, finished_at: now,
  });
  await notifyAgentCycle(fake.asFirestore(), mission, cycle);
  const alerts = fake.entries(COLLECTIONS.ASSISTANT_ALERTS);
  assert.equal(alerts.length, 1);
  const alert = alerts[0][1].data;
  assert.equal(alert.title, "Rearvy: Find investors for Rearvy");
  assert.match(String(alert.summary), /missing or invalid details/);
  assert.ok(!/Type validation|invalid_type|periodStart|Value:/.test(String(alert.summary)));
  assert.equal(alert.message_text, alert.summary);
  await notifyAgentCycle(fake.asFirestore(), mission, { ...cycle, id: "other", tenant_id: "other_company" });
  assert.equal(fake.entries(COLLECTIONS.ASSISTANT_ALERTS).length, 1);
  assert.equal(cycle.summary, rawSummary);
});
