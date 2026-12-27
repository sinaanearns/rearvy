import type { Firestore } from "firebase-admin/firestore";

import { AgentLimitError } from "../agent-errors";

/**
 * Computer time has no limit of its own: it follows the user's AI allowance.
 * Every click, command or page action needs an AI call, so when the daily AI
 * allowance (the same one chat uses) runs out, the agent's computer stops too.
 * A plan with more AI therefore gets more computer use, with nothing extra to
 * track.
 */
export type AiAllowanceVerdict = {
  allowed: boolean;
  scope: "user" | "shared" | null;
  resetAt: number | null;
};

export type AiAllowanceCheck = (userId: string, db: Firestore) => Promise<AiAllowanceVerdict>;

/** The chat allowance. Unmetered (free cloud AI off) always allows. */
export const checkChatAiAllowance: AiAllowanceCheck = async (userId, db) => {
  const { checkFreeCloudAllowance } = await import("@/lib/chat/free-cloud-allowance");
  const verdict = await checkFreeCloudAllowance(userId, db);
  if (!verdict) return { allowed: true, scope: null, resetAt: null };
  const scope = verdict.scope === "user" || verdict.scope === "shared" ? verdict.scope : null;
  return { allowed: verdict.allowed, scope, resetAt: verdict.resetAt };
};

export function aiAllowanceExhaustedMessage(verdict: AiAllowanceVerdict) {
  const when = verdict.resetAt
    ? ` It resets at ${new Date(verdict.resetAt).toISOString().slice(11, 16)} UTC.`
    : "";
  return verdict.scope === "shared"
    ? `Rearvy's shared free AI allowance is used up for today, so the computer is paused.${when}`
    : `You've used today's AI allowance, so your agent's computer is paused.${when}`;
}

/** Throws the user-presentable refusal when the AI allowance is spent. */
export async function assertAiAllowanceForComputer(
  db: Firestore,
  userId: string,
  check: AiAllowanceCheck = checkChatAiAllowance
) {
  const verdict = await check(userId, db);
  if (!verdict.allowed) {
    throw new AgentLimitError("ai_allowance", aiAllowanceExhaustedMessage(verdict), {
      resetsAt: verdict.resetAt ? new Date(verdict.resetAt).toISOString() : null,
    });
  }
  return verdict;
}
