import type { Firestore } from "firebase-admin/firestore";

import { createServerLogger } from "@/lib/server-logger";
import { FlowRunner } from "./runner";

const log = createServerLogger("FlowTick");

export type AutomationsTick =
  | { ok: true; due: number; started: number; skipped: number; resumed: number; recovered: number; pruned: number }
  | { ok: false; error: string };

/**
 * One pass of the automation scheduler, called from the Work scheduler tick:
 * start schedule triggers that came due (once per slot), continue runs that
 * were waiting, queued or abandoned by a dead worker, and trim old history.
 * It never throws, so a problem here cannot stop missions from running.
 */
export async function runAutomationsTick(db: Firestore, options: { limit?: number } = {}): Promise<AutomationsTick> {
  try {
    const runner = new FlowRunner({ db });
    const limit = Math.min(Math.max(options.limit ?? 25, 1), 50);
    const schedules = await runner.scanSchedules({ limit });
    const progress = await runner.sweep({ limit, deadlineMs: 40_000 });
    const pruned = await runner.prune({ limit: 10 });
    return { ok: true, ...schedules, ...progress, pruned };
  } catch (error) {
    log.error("Automation tick failed:", error);
    return { ok: false, error: error instanceof Error ? error.message.slice(0, 200) : "Unknown error" };
  }
}
