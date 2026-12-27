import type { WorkMission } from "@/lib/firebase/schema";
import type { WorkMissionCycle } from "../mission-runtime-contracts";

export type AgentActivityItem = {
  cycle: WorkMissionCycle;
  missionTitle: string;
};

/** A bounded timeline assembled only from the owner's currently visible tasks. */
export function selectAgentActivity(
  missions: WorkMission[],
  cycles: WorkMissionCycle[],
  limit = 10
): AgentActivityItem[] {
  const byId = new Map(missions.map((mission) => [mission.id, mission]));
  return cycles
    .flatMap((cycle) => {
      const mission = byId.get(cycle.mission_id);
      return mission &&
        mission.user_id === cycle.user_id &&
        mission.tenant_id === cycle.tenant_id
        ? [{ cycle, missionTitle: mission.title }]
        : [];
    })
    .sort((left, right) =>
      right.cycle.created_at.localeCompare(left.cycle.created_at)
    )
    .slice(0, Math.min(Math.max(Math.floor(limit), 0), 50));
}
