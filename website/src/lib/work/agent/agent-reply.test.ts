import assert from "node:assert/strict";
import test from "node:test";

import { buildMissionCreatePayload, createDefaultMissionForm } from "../mission-client";
import { normalizeWorkMissionCreateInput } from "../missions";
import type { WorkMissionCycle } from "../mission-runtime-contracts";
import { AgentConversationError, type AgentStoredMessage } from "./agent-conversation";
import { buildAgentReplyContext } from "./agent-reply";

function mission(id: string, userId = "owner") {
  return {
    id,
    ...normalizeWorkMissionCreateInput(buildMissionCreatePayload({
      ...createDefaultMissionForm(), title: id,
      objective: "Research consulting opportunities with verified public sources.",
    }), { userId, now: "2026-09-30T10:00:00.000Z" }),
  };
}

const current: AgentStoredMessage = {
  id: "message", user_id: "owner", tenant_id: "owner", role: "user",
  client_id: "a7e90945-0668-43bb-b28d-25c0205bf05e",
  text: "What did you do on the selected task?", mission_id: "selected-task",
  contract_version: 1, reply_to: null, coworker_id: null, attachments: [],
  created_at: "2026-09-30T11:00:00.000Z",
};

test("reply context keeps the selected task even when there are many newer tasks", () => {
  const tasks = Array.from({ length: 25 }, (_, index) => mission(`task-${index}`));
  const context = buildAgentReplyContext({
    current, messages: [current], missions: [...tasks, mission("selected-task")], cycles: [],
  });
  assert.match(context, /"id":"selected-task"/);
  assert.match(context, /"toolAccess":"selected"/);
  assert.match(context, /"external_spend_limit_cents":0/);
  assert.match(context, /A future plan may consider it, but no work was triggered/);
});

test("reply context excludes another tenant and distinguishes an obsolete steering note", () => {
  const context = buildAgentReplyContext({
    current,
    missions: [{ ...mission("selected-task"), version: 2 }, mission("private-foreign-task", "other")],
    messages: [current, { ...current, id: "foreign", user_id: "other", tenant_id: "other", text: "FOREIGN_SECRET" }],
    cycles: [{ id: "foreign-cycle", mission_id: "private-foreign-task", user_id: "other", tenant_id: "other", summary: "FOREIGN_CYCLE_SECRET" } as WorkMissionCycle],
  });
  assert.match(context, /does not steer a future plan because the task was edited/);
  assert.doesNotMatch(context, /FOREIGN_SECRET|FOREIGN_CYCLE_SECRET|private-foreign-task/);
  assert.throws(() => buildAgentReplyContext({
    current: { ...current, tenant_id: "other" }, messages: [], missions: [], cycles: [],
  }), AgentConversationError);
});
