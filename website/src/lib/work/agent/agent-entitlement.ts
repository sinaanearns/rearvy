import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import {
  AGENT_BETA_ALLOWANCE,
  AGENT_PAID_CONCURRENT_TASKS,
  type AgentAllowance,
} from "./agent-config";
import { AgentLimitError, type AgentLimitCode } from "./agent-errors";

/**
 * Who may start agent work, and under which limits.
 *
 * Rearvy is enterprise only, so every account is a paying account (`paid`): its
 * work is not drawn from a sponsored pool and keeps its per-mission budgets.
 * The invite-only free beta (`beta`, Rearvy-funded and metered against a shared
 * platform ceiling) has been retired; the tier name stays so stored usage
 * records keep their meaning.
 * - `none`: nothing new may start (only when the account cannot be read).
 *   Review, pause, export, and reset still work, because none of those paths
 *   ask for an entitlement.
 */
export type AgentEntitlementTier = "beta" | "paid" | "none";

/**
 * Which cloud computer the account gets. The plan does not change it:
 * - `single`: one machine for the account, shared by all of its agents. Every
 *   signed-in account gets it, paying, invited or not.
 * - `none`: no cloud computer; work that needs one is offered the user's own PC.
 */
export type AgentComputerAccess = "single" | "none";

export type AgentEntitlement = {
  tier: AgentEntitlementTier;
  /** True when the platform, not the user, pays for the work. */
  sponsored: boolean;
  allowance: AgentAllowance;
  concurrentTasks: number;
  computer: AgentComputerAccess;
  /** Cloud computers that may run at once. */
  computerCap: number;
  /** Why the tier is `none`; null otherwise. */
  code: Extract<
    AgentLimitCode,
    "not_invited" | "program_closed" | "entitlement_unavailable"
  > | null;
  reason: string | null;
};

function none(
  code: NonNullable<AgentEntitlement["code"]>,
  reason: string
): AgentEntitlement {
  // Agent work may be closed to this account, but its one cloud computer is not:
  // only an unreadable entitlement takes the computer away too.
  const keepsComputer = code !== "entitlement_unavailable";
  return {
    tier: "none",
    sponsored: false,
    allowance: { backgroundRuns: 0, browserSeconds: 0, codingSeconds: 0, activeSchedules: 0 },
    concurrentTasks: 0,
    computer: keepsComputer ? "single" : "none",
    computerCap: keepsComputer ? 1 : 0,
    code,
    reason,
  };
}

const PAID_ENTITLEMENT: AgentEntitlement = {
  tier: "paid",
  sponsored: false,
  allowance: AGENT_BETA_ALLOWANCE,
  concurrentTasks: AGENT_PAID_CONCURRENT_TASKS,
  computer: "single",
  computerCap: 1,
  code: null,
  reason: null,
};

/**
 * Reads the account's entitlement on the server. Nothing from the request is
 * consulted, so a client cannot claim a tier. Every readable account is an
 * enterprise (paid) account; a read failure fails closed for new work rather
 * than assuming access.
 */
export async function resolveAgentEntitlement(
  db: Firestore,
  userId: string
): Promise<AgentEntitlement> {
  try {
    await db.collection(COLLECTIONS.PROFILES).doc(userId).get();
    return { ...PAID_ENTITLEMENT };
  } catch {
    return none(
      "entitlement_unavailable",
      "Your agent access could not be verified right now, so no new work was started. Try again shortly."
    );
  }
}

/** Throws the user-presentable refusal when the tier cannot start new work. */
export function assertAgentMayStartWork(entitlement: AgentEntitlement) {
  if (entitlement.tier !== "none") return;
  throw new AgentLimitError(
    entitlement.code ?? "entitlement_unavailable",
    entitlement.reason ?? "Agent work is not available for this account."
  );
}
