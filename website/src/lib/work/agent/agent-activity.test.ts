import assert from "node:assert/strict";
import test from "node:test";

import type { WorkMission } from "@/lib/firebase/schema";
import type { WorkMissionCycle } from "../mission-runtime-contracts";
import { selectAgentActivity } from "./agent-activity";

test("agent activity shows newest owned task cycles and excludes foreign records", () => {
  const missions = [
    { id: "a", user_id: "owner", tenant_id: "owner", title: "First" },
    { id: "b", user_id: "owner", tenant_id: "owner", title: "Second" },
  ] as WorkMission[];
  const cycles = [
    { id: "old", mission_id: "a", user_id: "owner", tenant_id: "owner", created_at: "2026-09-29T12:00:00Z" },
    { id: "new", mission_id: "b", user_id: "owner", tenant_id: "owner", created_at: "2026-09-30T12:00:00Z" },
    { id: "foreign", mission_id: "a", user_id: "other", tenant_id: "other", created_at: "2026-10-01T12:00:00Z" },
    { id: "missing", mission_id: "gone", user_id: "owner", tenant_id: "owner", created_at: "2026-10-02T12:00:00Z" },
  ] as WorkMissionCycle[];
  assert.deepEqual(selectAgentActivity(missions, cycles, 2).map((item) => [item.cycle.id, item.missionTitle]), [
    ["new", "Second"], ["old", "First"],
  ]);
});
