import assert from "node:assert/strict";
import test from "node:test";
import { listAgentStoredMessages } from "./agent/agent-conversation";
import { InMemoryFirestore } from "./agent/in-memory-firestore";
import { COLLECTIONS } from "../firebase/schema";
import { listRecentMissionCycles } from "./mission-cycle-store";

test("a selected worker's older messages are read before applying the limit", async () => {
  const db = new InMemoryFirestore().asFirestore();
  for (let i = 0; i < 65; i++) {
    await db.collection(COLLECTIONS.WORK_AGENT_MESSAGES).doc(`m${i}`).set({
      user_id: "owner", tenant_id: "owner", role: "user", text: `Message ${i}`,
      coworker_id: i < 2 ? "selected" : "busy", created_at: i < 2 ? "2026-09-01T00:00:00.000Z" : "2026-10-01T00:00:00.000Z",
    });
  }
  const rows = await listAgentStoredMessages(db, "owner", 2, "selected");
  assert.equal(rows.length, 2);
  assert.ok(rows.every((row) => row.coworker_id === "selected"));
  assert.deepEqual(await listAgentStoredMessages(db, "other", 2, "selected"), []);
});

test("a view with no tasks performs no cycle query", async () => {
  const db = new InMemoryFirestore().asFirestore();
  db.collection = () => { throw new Error("This view should not query cycles"); };
  assert.deepEqual(await listRecentMissionCycles(db, "owner", 100, []), []);
});

test("cycle history reads only the requested task's execution records", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const make = (mission_id: string, user_id = "owner") => ({
    user_id, tenant_id: user_id, mission_id, contract_version: 1, plan_id: "plan",
    cycle_type: "execution", trigger: "manual", worker_id: "worker", user_slot_id: "slot",
    status: "completed", action_ids: [], receipt_ids: [], artifact_id: null,
    summary: null, error: null, lease_expires_at: "2026-10-04T01:00:00.000Z",
    agent_event_id: null, created_at: "2026-10-04T00:00:00.000Z", updated_at: "2026-10-04T00:00:00.000Z", started_at: null, finished_at: null,
  });
  await db.collection(COLLECTIONS.WORK_MISSION_CYCLES).doc("wanted").set(make("task-a"));
  await db.collection(COLLECTIONS.WORK_MISSION_CYCLES).doc("unrelated").set(make("task-b"));
  await db.collection(COLLECTIONS.WORK_MISSION_CYCLES).doc("foreign").set(make("task-a", "other"));
  const cycles = await listRecentMissionCycles(db, "owner", 100, ["task-a"]);
  assert.deepEqual(cycles.map((cycle) => cycle.id), ["wanted"]);
});
