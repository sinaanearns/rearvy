import type { WorkMission } from "@/lib/firebase/schema";
import type { CoworkerQuality } from "./coworker-ecosystem";
import type { Coworker } from "./coworker-model";
import { missionBelongsTo } from "./coworker-status";

/**
 * Who should do a piece of work, and who has stopped earning a place.
 *
 * Both are pure functions of what the mission engine already records, so the
 * answer can be explained and re-checked: no model decides it, and nothing here
 * grants a worker any access it did not have.
 */

/** What an objective seems to need, by the ability that provides it. */
const NEEDS: ReadonlyArray<{ ability: string; pattern: RegExp }> = [
  { ability: "web-research", pattern: /\b(research|find|search|look\s*up|investigat\w*|competitors?|investors?|leads?|clients?|prospects?|market|news|sources?)\b/i },
  { ability: "browser-operator", pattern: /\b(browse|website|web\s*site|click|fill|sign\s*up|log\s*in|submit|post|form|page|portal)\b/i },
  { ability: "cloud-computer", pattern: /\b(code|script|build|compile|test|debug|program|deploy|data\s*processing|scrape)\b/i },
  { ability: "commerce-ops", pattern: /\b(email|inbox|calendar|customers?|support|orders?|shop|store|gmail|reply|follow[\s-]*up)\b/i },
  { ability: "documents", pattern: /\b(write|draft|report|document|proposal|memo|newsletter|brief|copy|article|post)\b/i },
  { ability: "business-data", pattern: /\b(revenue|sales|traffic|analytics|numbers|metrics|orders|conversion|performance)\b/i },
  { ability: "media-studio", pattern: /\b(video|youtube|podcast|audio|transcript)\b/i },
];

export function neededAbilities(objective: string) {
  return NEEDS.filter((need) => need.pattern.test(objective)).map((need) => need.ability);
}

function tokens(text: string) {
  return new Set(text.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []);
}

export type TrackRecord = {
  cycles: number;
  actions: number;
  /** Actions taken per cycle, 0 to 1; null when there is no history to judge. */
  productivity: number | null;
  liveTasks: number;
};

const LIVE = new Set<WorkMission["status"]>([
  "active",
  "running",
  "sleeping",
  "awaiting_action_approval",
  "waiting_external",
  "evaluating",
]);

export function trackRecord(missions: readonly WorkMission[]): TrackRecord {
  const cycles = missions.reduce((sum, mission) => sum + mission.usage.cycles, 0);
  const actions = missions.reduce((sum, mission) => sum + mission.usage.actions, 0);
  return {
    cycles,
    actions,
    // Too little history is "unknown", never "bad": a new worker gets a fair start.
    productivity: cycles >= 3 ? Math.min(1, actions / cycles) : null,
    liveTasks: missions.filter((mission) => LIVE.has(mission.status)).length,
  };
}

export type WorkerScore = {
  worker: Coworker;
  score: number;
  reasons: string[];
};

/**
 * Ranks the workers who could take an objective, best first. Retired workers
 * and excluded ids never appear. The score blends fit (what the role, title and
 * evidence-backed lessons say), whether it holds the abilities the work needs,
 * its track record, and how loaded it already is.
 */
export function rankWorkersForWork(
  objective: string,
  candidates: ReadonlyArray<{
    worker: Coworker;
    missions: readonly WorkMission[];
    qualities?: readonly CoworkerQuality[];
  }>,
  options: { excludeIds?: readonly string[] } = {}
): WorkerScore[] {
  const wanted = tokens(objective);
  const needs = neededAbilities(objective);
  const excluded = new Set(options.excludeIds ?? []);

  return candidates
    .filter(({ worker }) => !worker.retired_at && !excluded.has(worker.id))
    .map(({ worker, missions, qualities = [] }) => {
      const reasons: string[] = [];
      let score = 0;

      const profile = tokens(`${worker.name} ${worker.title} ${worker.role}`);
      const overlap = [...profile].filter((word) => wanted.has(word)).length;
      if (overlap > 0) {
        score += Math.min(overlap, 6) * 2;
        reasons.push("its role matches the work");
      }

      const lessons = qualities.filter(
        (quality) =>
          quality.source_coworker_id === worker.id ||
          worker.quality_ids?.includes(quality.id)
      );
      const lessonHits = lessons.filter((quality) =>
        [...tokens(quality.lesson)].some((word) => wanted.has(word))
      ).length;
      if (lessonHits > 0) {
        score += Math.min(lessonHits, 4);
        reasons.push("it has proven lessons for this");
      }

      if (needs.length > 0) {
        if (worker.ability_ids === null) {
          score += 1;
        } else {
          const have = needs.filter((ability) => worker.ability_ids!.includes(ability));
          score += have.length * 2 - (needs.length - have.length) * 2;
          if (have.length === needs.length) reasons.push("it has every ability the work needs");
          else if (have.length === 0) reasons.push("it lacks the abilities the work needs");
        }
      }

      const record = trackRecord(missions.filter((mission) => missionBelongsTo(mission, worker.id, worker.is_default)));
      score += record.productivity === null ? 2.5 : record.productivity * 5;
      if (record.productivity !== null && record.productivity >= 0.5) reasons.push("it has a good track record");
      score -= Math.max(0, record.liveTasks - 1);
      if (record.liveTasks > 2) reasons.push("but it is already busy");

      return { worker, score, reasons };
    })
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.worker.created_at.localeCompare(right.worker.created_at) ||
        left.worker.id.localeCompare(right.worker.id)
    );
}

/** A worker needs this many cycles in a row without progress before it can be culled. */
export const CULL_AFTER_IDLE_CYCLES = 8;

export type CullVerdict = { cull: false } | { cull: true; reason: string };

/**
 * Whether a worker has earned its retirement. It has when every task it has
 * really run is stuck at a long streak of cycles that produced nothing, and
 * nothing it owns is waiting on the owner. Waiting for approval, being stopped,
 * an allowance running out and a provider outage are not the worker's fault and
 * never count: only cycles that ran and achieved nothing do.
 */
export function assessCull(
  worker: Pick<Coworker, "id" | "is_default" | "retired_at">,
  missions: readonly WorkMission[]
): CullVerdict {
  if (worker.is_default || worker.retired_at) return { cull: false };
  const mine = missions.filter((mission) => missionBelongsTo(mission, worker.id, false));
  const run = mine.filter((mission) => mission.usage.cycles >= 3);
  if (run.length === 0) return { cull: false };
  if (mine.some((mission) => mission.status === "awaiting_action_approval")) return { cull: false };
  if (!run.some((mission) => mission.usage.cycles >= CULL_AFTER_IDLE_CYCLES)) return { cull: false };
  // Productive anywhere means keep: one working task outweighs a stuck one.
  if (run.some((mission) => mission.no_progress_cycles < CULL_AFTER_IDLE_CYCLES)) return { cull: false };
  const idle = Math.max(...run.map((mission) => mission.no_progress_cycles));
  return {
    cull: true,
    reason: `Retired automatically: ${idle} cycles in a row produced nothing.`,
  };
}
