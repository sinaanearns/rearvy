import type { Firestore } from "firebase-admin/firestore";

import type { WorkMission } from "@/lib/firebase/schema";
import { listWorkMissions } from "../mission-store";
import { listCoworkerQualities } from "./coworker-ecosystem-store";
import { retireCoworker } from "./coworker-ecosystem-store";
import { CoworkerValidationError, type Coworker } from "./coworker-model";
import { assessCull, rankWorkersForWork, type WorkerScore } from "./coworker-selection";
import { listCoworkers } from "./coworker-store";
import { startCoworkerWork } from "./coworker-work";

/** Marks work that one worker passed to another, so the chain stays bounded. */
export const HANDOFF_PREFIX = "Handed over";

/** Handed-over tasks allowed to be alive at once, so workers cannot pass work in circles. */
export const HANDOFF_LIVE_LIMIT = 5;

const LIVE = new Set<WorkMission["status"]>([
  "draft",
  "active",
  "running",
  "sleeping",
  "awaiting_action_approval",
  "waiting_external",
  "evaluating",
]);

export type HandOffInput = {
  instruction: string;
  /** The worker passing the work on, so it is not handed straight back to itself. */
  fromCoworkerId?: string | null;
  /** A specific worker to give it to; otherwise the best fit is chosen. */
  toCoworkerId?: string | null;
  timezone?: string;
};

export type HandOffResult = {
  worker: Coworker;
  mission: WorkMission;
  reasons: string[];
  /** Everyone who could have taken it, best first, so the choice can be explained. */
  ranking: Array<{ id: string; name: string; score: number }>;
};

/**
 * Passes a piece of work to the worker best placed to do it.
 *
 * It goes through `startCoworkerWork`, so the recipient's task is an ordinary
 * mission under every gate a task from the owner has: entitlement, the open-task
 * cap, boundaries, approvals. Choosing a worker never gives it anything: it
 * works with its own abilities, and the owner sees the task in its channel.
 */
export async function handOffWork(
  db: Firestore,
  userId: string,
  input: HandOffInput
): Promise<HandOffResult> {
  const instruction = input.instruction.trim();
  if (instruction.length < 10) {
    throw new CoworkerValidationError("Say what needs doing.");
  }
  const [workers, missions, qualities] = await Promise.all([
    listCoworkers(db, userId),
    listWorkMissions(db, userId, 100),
    listCoworkerQualities(db, userId).catch(() => []),
  ]);

  const alive = missions.filter(
    (mission) => mission.title.startsWith(HANDOFF_PREFIX) && LIVE.has(mission.status)
  ).length;
  if (alive >= HANDOFF_LIVE_LIMIT) {
    throw new CoworkerValidationError(
      `${HANDOFF_LIVE_LIMIT} handed-over tasks are already in progress. Let some finish first.`,
      409
    );
  }

  const from = workers.find((worker) => worker.id === input.fromCoworkerId) ?? null;
  const ranking: WorkerScore[] = rankWorkersForWork(
    instruction,
    workers.map((worker) => ({ worker, missions, qualities })),
    { excludeIds: from ? [from.id] : [] }
  );

  let chosen: WorkerScore | undefined;
  if (input.toCoworkerId) {
    chosen = ranking.find((entry) => entry.worker.id === input.toCoworkerId);
    if (!chosen) {
      throw new CoworkerValidationError("That worker is not available to take this.", 409);
    }
  } else {
    chosen = ranking[0];
  }
  if (!chosen) {
    throw new CoworkerValidationError("No other worker is free to take this.", 409);
  }

  const label = from ? `${HANDOFF_PREFIX} from ${from.name}` : HANDOFF_PREFIX;
  const result = await startCoworkerWork(db, userId, chosen.worker.id, {
    instruction: `${label}: ${instruction}`,
    mode: "continuous",
    acknowledgeContinuous: true,
    timezone: input.timezone,
  });

  return {
    worker: chosen.worker,
    mission: result.mission,
    reasons: chosen.reasons,
    ranking: ranking.slice(0, 5).map((entry) => ({
      id: entry.worker.id,
      name: entry.worker.name,
      score: Math.round(entry.score * 10) / 10,
    })),
  };
}

/**
 * Retires every worker that has stopped earning its place. Retirement keeps the
 * worker's history and lessons, stops its tasks, and takes it out of its groups;
 * it is not deletion. The default worker is never retired.
 */
export async function cullUselessWorkers(db: Firestore, userId: string) {
  const [workers, missions] = await Promise.all([
    listCoworkers(db, userId),
    listWorkMissions(db, userId, 100),
  ]);
  const culled: Array<{ id: string; name: string; reason: string }> = [];
  for (const worker of workers) {
    const verdict = assessCull(worker, missions);
    if (!verdict.cull) continue;
    try {
      await retireCoworker(db, userId, worker.id, {
        expectedVersion: worker.version,
        reason: verdict.reason,
      });
      culled.push({ id: worker.id, name: worker.name, reason: verdict.reason });
    } catch {
      // A concurrent edit means the next cycle re-checks; never fail the caller.
    }
  }
  return culled;
}
