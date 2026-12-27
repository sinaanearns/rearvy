import assert from "node:assert/strict";
import test from "node:test";

import { detectMissionAlerts } from "./mission-observability";

test("mission observability detects an expired active cycle", () => {
  const alerts = detectMissionAlerts(
    {
      mission: {
        id: "mission_1",
        status: "running",
        budget: {
          max_cycles: 1,
          max_total_actions: 5,
          max_actions_per_cycle: 5,
          model_cost_limit_cents: 100,
          max_runtime_minutes: 30,
          external_spend_limit_cents: 0,
        },
        usage: {
          cycles: 0,
          actions: 0,
          model_cost_cents: 0,
          runtime_minutes: 0,
          external_spend_cents: 0,
        },
        lease_owner: null,
        lease_expires_at: null,
        consecutive_failures: 0,
        stop_conditions: {
          deadline_at: null,
          max_consecutive_failures: 3,
          max_no_progress_cycles: 3,
        },
      },
      cycles: [
        {
          id: "cycle_1",
          status: "running",
          lease_expires_at: "2025-01-01T00:00:00.000Z",
          action_ids: ["action_1"],
          receipt_ids: [],
        },
      ],
    },
    "2025-01-02T00:00:00.000Z"
  );

  assert.equal(alerts[0]?.kind, "stuck_lease");
});
