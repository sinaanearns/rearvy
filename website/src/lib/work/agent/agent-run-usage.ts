import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import { settleAgentUsage } from "./agent-usage-ledger";

const log = createServerLogger("AgentRunUsage");

/** Reservation key for a claimed mission cycle. One cycle, one charge. */
export function cycleUsageKey(cycleId: string) {
  return `cycle:${cycleId}`;
}

/** Reservation key for one plan-generation attempt. */
export function planUsageKey(planId: string, claimId: string) {
  return `plan:${planId}:${claimId}`;
}

/**
 * Refunds the run charged to a cycle that never reached the provider: one that
 * was paused, canceled, edited, or failed to queue before its worker began. A
 * cycle that started keeps its charge. Best effort, because the periodic sweep
 * settles whatever this misses, and a missed refund only over-counts.
 */
export async function releaseUnstartedCycleUsage(
  db: Firestore,
  input: { userId: string; cycleId: string | null | undefined; now?: string }
) {
  if (!input.cycleId || input.cycleId.includes("/")) return;
  try {
    const cycle = await db
      .collection(COLLECTIONS.WORK_MISSION_CYCLES)
      .doc(input.cycleId)
      .get();
    const data = cycle.data();
    if (cycle.exists && data) {
      const startedAt = data.started_at;
      if (typeof startedAt === "string" && startedAt.length > 0) return;
      if (data.user_id !== input.userId) return;
    }
    await settleAgentUsage(db, {
      userId: input.userId,
      key: cycleUsageKey(input.cycleId),
      outcome: "release",
      now: input.now,
    });
  } catch (error) {
    log.warn("Could not refund an unstarted cycle's usage:", error);
  }
}
