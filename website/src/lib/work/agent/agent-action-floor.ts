import type { WorkMissionRiskClass } from "@/lib/firebase/schema";
import type { MissionPolicyDecision } from "../mission-policy";

/**
 * The platform's floor for autonomous action.
 *
 * A mission's own action policy, an autopilot grant, and any user rule can only
 * make execution stricter than this. The floor is applied where an action is
 * about to execute, so it holds for every entry point that reaches execution:
 * a manual run, a scheduled wake, a retried delivery, a resumed approval, and a
 * mission whose stored policy predates the rule.
 *
 * The careful setting (`ask`, and the only one a mission has unless its owner
 * chose otherwise):
 *
 * - Outbound messages, public posts, payments or financial commits, and any
 *   other write need the owner's exact approval of that payload.
 * - Deletion, credential access, and administration are never run by an agent;
 *   the owner is handed the task instead.
 *
 * Full access (`fullAccess`) is something an owner chooses and confirms for an
 * autopilot mission, and it is only honoured while their grant is current for
 * the exact contract (see `isMissionFullAccessGranted`). It moves exactly one
 * line: routine writes run on their own. Everything critical still asks, and
 * more of it does than before, since deletion and administration are put to the
 * owner for approval instead of being refused outright. Credentials are never
 * used.
 */
export const AGENT_APPROVAL_REQUIRED_RISKS: readonly WorkMissionRiskClass[] = [
  "write",
  "publish",
  "financial",
];

export const AGENT_HAND_OFF_RISKS: readonly WorkMissionRiskClass[] = [
  "destructive",
  "credential",
  "admin",
];

/** What still needs the owner's exact approval once routine writes are automatic. */
export const FULL_ACCESS_APPROVAL_REQUIRED_RISKS: readonly WorkMissionRiskClass[] = [
  "publish",
  "financial",
  "destructive",
  "admin",
];

export const FULL_ACCESS_HAND_OFF_RISKS: readonly WorkMissionRiskClass[] = [
  "credential",
];

export function agentRiskNeedsExactApproval(
  risk: WorkMissionRiskClass,
  options: { fullAccess?: boolean } = {}
) {
  return (
    options.fullAccess === true
      ? FULL_ACCESS_APPROVAL_REQUIRED_RISKS
      : AGENT_APPROVAL_REQUIRED_RISKS
  ).includes(risk);
}

export function agentRiskIsHandOff(
  risk: WorkMissionRiskClass,
  options: { fullAccess?: boolean } = {}
) {
  return (
    options.fullAccess === true
      ? FULL_ACCESS_HAND_OFF_RISKS
      : AGENT_HAND_OFF_RISKS
  ).includes(risk);
}

/** Clamps a policy decision to the floor. Never loosens one. */
export function applyAgentSafetyFloor(
  decision: MissionPolicyDecision,
  options: { fullAccess?: boolean } = {}
): MissionPolicyDecision {
  const risk = decision.action.risk;

  if (agentRiskIsHandOff(risk, options) && decision.decision !== "deny") {
    return {
      ...decision,
      decision: "deny",
      reasons: [
        ...decision.reasons,
        `Rearvy never runs '${risk}' actions on its own. It can prepare the task for you to do yourself.`,
      ],
    };
  }

  if (agentRiskNeedsExactApproval(risk, options) && decision.decision === "allow") {
    return {
      ...decision,
      decision: "require_approval",
      reasons: [
        ...decision.reasons,
        `'${risk}' actions always need your exact approval, so this one is waiting for you.`,
      ],
    };
  }

  return decision;
}
