import assert from "node:assert/strict";
import test from "node:test";

import type { MissionPolicyDecision } from "../mission-policy";
import type { WorkMissionRiskClass } from "@/lib/firebase/schema";
import {
  agentRiskIsHandOff,
  agentRiskNeedsExactApproval,
  applyAgentSafetyFloor,
} from "./agent-action-floor";

function decision(
  risk: WorkMissionRiskClass,
  outcome: MissionPolicyDecision["decision"]
): MissionPolicyDecision {
  return {
    decision: outcome,
    reasons: ["base"],
    actionDigest: "a".repeat(64),
    action: {
      id: "act",
      capabilityId: "cap",
      toolName: "tool",
      risk,
      arguments: {},
      modelCostCents: 0,
      externalSpendCents: 0,
    },
  };
}

test("read and draft actions are left exactly as the contract decided", () => {
  for (const risk of ["read", "draft"] as const) {
    for (const outcome of ["allow", "require_approval", "deny"] as const) {
      assert.deepEqual(applyAgentSafetyFloor(decision(risk, outcome)), decision(risk, outcome));
    }
  }
});

test("an outbound, public, financial, or write action can never run on an automatic allow", () => {
  for (const risk of ["write", "publish", "financial"] as const) {
    const floored = applyAgentSafetyFloor(decision(risk, "allow"));

    assert.equal(floored.decision, "require_approval", risk);
    assert.ok(floored.reasons.some((reason) => /exact approval/i.test(reason)));
    assert.equal(agentRiskNeedsExactApproval(risk), true);
  }
});

test("deletion, credential access, and administration are handed back, never run", () => {
  for (const risk of ["destructive", "credential", "admin"] as const) {
    for (const outcome of ["allow", "require_approval"] as const) {
      const floored = applyAgentSafetyFloor(decision(risk, outcome));

      assert.equal(floored.decision, "deny", `${risk}/${outcome}`);
      assert.ok(floored.reasons.some((reason) => /never runs/i.test(reason)));
    }
    assert.equal(agentRiskIsHandOff(risk), true);
  }
});

test("the floor never loosens a decision", () => {
  for (const risk of ["write", "publish", "financial", "destructive", "credential", "admin"] as const) {
    assert.equal(applyAgentSafetyFloor(decision(risk, "deny")).decision, "deny");
  }
  assert.equal(applyAgentSafetyFloor(decision("publish", "require_approval")).decision, "require_approval");
});
