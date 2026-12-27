import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS, type WorkMission } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "../agent/in-memory-firestore";
import { normalizeWorkMissionCreateInput } from "../missions";
import { listAuditEvents } from "./audit-feed";

const T0 = "2026-10-02T09:00:00.000Z";

function mission(id: string, coworkerId: string | null, userId = "alice"): WorkMission {
  return {
    id,
    ...normalizeWorkMissionCreateInput(
      {
        title: `Mission ${id}`,
        objective: "Keep researching and drafting follow-ups for my open leads until told to stop.",
        objectiveMode: "adaptive",
        successMetrics: [],
      },
      { userId, now: T0 }
    ),
    coworker_id: coworkerId,
  };
}

function receipt(
  missionId: string,
  id: string,
  status: string,
  minute: number,
  overrides: Record<string, unknown> = {}
) {
  const at = new Date(Date.parse(T0) + minute * 60_000).toISOString();
  return {
    id,
    data: {
      user_id: "alice",
      tenant_id: "alice",
      mission_id: missionId,
      cycle_id: `${missionId}_cycle_1`,
      action_id: `action_${id}`,
      contract_version: 1,
      capability_id: "documents",
      tool_name: "generateDocument",
      mcp_server_id: null,
      operation_name: null,
      risk: "draft",
      action_digest: id.padEnd(64, "a").slice(0, 64).replace(/[^a-f0-9]/g, "a"),
      idempotency_key: `k_${id}`,
      status,
      approval_request_id: null,
      external_job_id: null,
      input_summary: 'generateDocument: {"title":"Brief"}',
      output_summary: status === "succeeded" ? "Draft written." : null,
      evidence: [],
      policy_reasons: ["Risk class 'draft' is allowed by the active contract."],
      error: status === "denied" ? "Mission policy denied the proposed action." : null,
      started_at: at,
      finished_at: status === "started" ? null : at,
      created_at: at,
      updated_at: at,
      ...overrides,
    },
  };
}

type Row = { id: string; data: Record<string, unknown> };

async function seed(fake: InMemoryFirestore, rows: Row[]) {
  for (const row of rows) {
    await fake.collection(COLLECTIONS.WORK_ACTION_RECEIPTS).doc(row.id).set(row.data);
  }
}

test("the feed shows permitted, refused, failed and waiting actions, newest first", async () => {
  const fake = new InMemoryFirestore();
  await seed(fake, [
    receipt("m1", "aaaa1", "succeeded", 1),
    receipt("m1", "bbbb2", "denied", 2, {
      policy_reasons: ['Blocked by your boundary "No documents".'],
    }),
    receipt("m1", "cccc3", "failed", 3, { error: "upstream is down" }),
    receipt("m1", "dddd4", "awaiting_approval", 4),
  ]);
  const events = await listAuditEvents(fake.asFirestore(), "alice", [mission("m1", "w1")]);
  assert.deepEqual(
    events.map((event) => event.outcome),
    ["waiting", "failed", "refused", "permitted"]
  );
  const refused = events.find((event) => event.outcome === "refused");
  assert.match(refused?.reasons.join(" ") ?? "", /Blocked by your boundary "No documents"/);
  assert.equal(refused?.coworkerId, "w1");
  assert.equal(refused?.action, "generateDocument");
  assert.equal(events.find((event) => event.outcome === "failed")?.result, "upstream is down");
});

test("the feed can be narrowed to one worker, with the pre-roster work going to the default", async () => {
  const fake = new InMemoryFirestore();
  await seed(fake, [
    receipt("m_a", "a1", "succeeded", 1),
    receipt("m_b", "b1", "succeeded", 2),
    receipt("m_old", "o1", "succeeded", 3),
  ]);
  const missions = [mission("m_a", "worker_a"), mission("m_b", "worker_b"), mission("m_old", null)];
  const db = fake.asFirestore();
  assert.deepEqual(
    (await listAuditEvents(db, "alice", missions, { coworkerId: "worker_a" })).map((e) => e.missionId),
    ["m_a"]
  );
  assert.deepEqual(
    (
      await listAuditEvents(db, "alice", missions, {
        coworkerId: "worker_default",
        includeUnassigned: true,
      })
    ).map((e) => e.missionId),
    ["m_old"]
  );
  assert.equal((await listAuditEvents(db, "alice", missions)).length, 3);
});

test("a receipt that is not the owner's never appears, whatever the query returned", async () => {
  const fake = new InMemoryFirestore();
  await seed(fake, [
    receipt("m1", "mine1", "succeeded", 1),
    receipt("m1", "theirs", "succeeded", 2, { user_id: "mallory", tenant_id: "mallory" }),
  ]);
  const events = await listAuditEvents(fake.asFirestore(), "alice", [mission("m1", null)]);
  assert.deepEqual(events.map((event) => event.id), ["mine1"]);
  const foreign = await listAuditEvents(fake.asFirestore(), "mallory", [mission("m1", null, "alice")]);
  assert.deepEqual(foreign, [], "another owner's missions are ignored outright");
});

test("malformed receipts are skipped and the limit is honored", async () => {
  const fake = new InMemoryFirestore();
  await seed(fake, [
    receipt("m1", "good1", "succeeded", 1),
    receipt("m1", "good2", "succeeded", 2),
    receipt("m1", "good3", "succeeded", 3),
    { id: "broken", data: { user_id: "alice", mission_id: "m1", created_at: "2026-10-02T09:10:00.000Z" } },
  ]);
  const events = await listAuditEvents(fake.asFirestore(), "alice", [mission("m1", null)], { limit: 2 });
  assert.deepEqual(events.map((event) => event.id), ["good3", "good2"]);
});
