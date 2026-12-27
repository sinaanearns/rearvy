import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { isContinuousMission } from "./continuous-mode";
import { normalizeWorkMissionDocument } from "../missions";
import { getMissionClaimBlockReason } from "../mission-scheduler";

/**
 * Keeps continuous missions running between scheduler invocations.
 *
 * The platform's cron is the recovery path and fires rarely, so a worker that
 * should "just keep going" needs something that wakes it again right after its
 * cycle ends. Each scheduler run therefore looks for the next continuous wake;
 * if it is close, the run schedules one more run for that moment (through
 * `after`, so it never delays the response) and the chain continues.
 *
 * The chain is a convenience, never the authority. Every link goes through the
 * same lease, entitlement, kill-switch and approval checks as any other
 * claim, a broken link is repaired by the cron, an open workspace tab or the
 * desktop app, and several chains racing for one mission converge on one lease.
 */

/** A wake further away than this is left to the cron, a tab or the desktop app. */
export const CHAIN_MAX_WAIT_MS = 120_000;

/** Links are never closer together than this, so a stuck mission cannot spin. */
export const CHAIN_MIN_GAP_MS = 1_000;

/**
 * A chain stops after this many links in a row that found nothing to do. A link
 * that ran a cycle resets the count, so a worker that is working is never cut
 * off, while a chain that only spins ends and waits for the next heartbeat.
 */
export const CHAIN_MAX_DEPTH = 120;

export const CHAIN_DEPTH_HEADER = "x-work-chain-depth";

type Env = Record<string, string | undefined>;

const OFF_VALUES = new Set(["0", "false", "off", "disabled"]);

export function isContinuousChainEnabled(env: Env = process.env) {
  const value = env.WORK_CONTINUOUS_CHAIN?.trim().toLowerCase();
  return value === undefined || value === "" || !OFF_VALUES.has(value);
}

export function parseChainDepth(value: string | null | undefined) {
  const depth = Number(value);
  return Number.isInteger(depth) && depth >= 0 && depth <= CHAIN_MAX_DEPTH
    ? depth
    : 0;
}

/**
 * The earliest moment a continuous mission could be claimed again, among those
 * that nothing but the clock is holding back. A mission blocked for any other
 * reason (a lease, a deadline, a spent ceiling, a revoked grant) is skipped, so
 * the chain never spins waiting for something time cannot fix.
 */
export async function earliestContinuousWake(
  db: Firestore,
  options: { now?: Date; horizonMs?: number } = {}
): Promise<string | null> {
  const now = options.now ?? new Date();
  const horizon = new Date(
    now.getTime() + (options.horizonMs ?? CHAIN_MAX_WAIT_MS)
  ).toISOString();
  const snapshot = await db
    .collection(COLLECTIONS.WORK_MISSIONS)
    .where("status", "==", "sleeping")
    .where("next_wake_at", "<=", horizon)
    .orderBy("next_wake_at", "asc")
    .limit(50)
    .get();

  let earliest: string | null = null;
  for (const document of snapshot.docs) {
    let mission;
    try {
      mission = normalizeWorkMissionDocument(document.id, document.data());
    } catch {
      continue;
    }
    if (!isContinuousMission(mission) || !mission.next_wake_at) continue;
    if (
      getMissionClaimBlockReason(mission, now.toISOString(), {
        ignoreSchedule: true,
      })
    ) {
      continue;
    }
    if (earliest === null || mission.next_wake_at < earliest) {
      earliest = mission.next_wake_at;
    }
  }
  return earliest;
}

/** The idle count the next link should carry, given what this one did. */
export function nextIdleDepth(currentIdleDepth: number, didWork: boolean) {
  return didWork ? 0 : currentIdleDepth + 1;
}

/**
 * How long to wait before the next link, or null when there should not be one:
 * the wake is too far off, or the chain has run its course.
 */
export function chainDelayMs(
  nextWakeAt: string | null,
  now: Date,
  idleDepth: number
) {
  if (!nextWakeAt || idleDepth >= CHAIN_MAX_DEPTH) return null;
  const wait = new Date(nextWakeAt).getTime() - now.getTime();
  if (!Number.isFinite(wait) || wait > CHAIN_MAX_WAIT_MS) return null;
  return Math.max(CHAIN_MIN_GAP_MS, wait);
}

/** Calls the scheduler once more. Errors are swallowed: the cron repairs a gap. */
export async function fireSchedulerLink(input: {
  origin: string;
  secret: string;
  idleDepth: number;
  fetchImpl?: typeof fetch;
}) {
  const url = new URL("/api/internal/work/scheduler/run", input.origin);
  url.searchParams.set("run", "1");
  try {
    await (input.fetchImpl ?? fetch)(url, {
      method: "POST",
      headers: {
        "x-work-scheduler-secret": input.secret,
        [CHAIN_DEPTH_HEADER]: String(input.idleDepth),
      },
      cache: "no-store",
    });
  } catch {
    // The next cron, heartbeat or desktop check restarts the chain.
  }
}

export function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}
