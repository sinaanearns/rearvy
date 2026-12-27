"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { WorkActionRequest, WorkMission } from "@/lib/firebase/schema";
import { startVisiblePolling, WORK_REFRESH_EVENT } from "@/lib/visible-polling";
import {
  deriveCoworkerStatus,
  isDueForNudge,
  resumableMissions,
  stoppableMissions,
  type CoworkerStatus,
} from "@/lib/work/coworkers/coworker-status";
import {
  parseMissionActionRequestListPayload,
  parseMissionCycleListPayload,
  parseMissionListPayload,
  parseMissionMutationPayload,
} from "@/lib/work/mission-client";
import type { WorkMissionCycle } from "@/lib/work/mission-runtime-contracts";
import {
  ApiError,
  authFetch,
  readSlaves,
  type AbilityInfo,
  type Slave,
} from "./slave-api";

const POLL_MS = 30_000;

export type WorkspaceData = {
  slaves: Slave[];
  abilities: AbilityInfo[];
  rosterLimit: number;
  missions: WorkMission[];
  cycles: WorkMissionCycle[];
  actionRequests: WorkActionRequest[];
  loading: boolean;
  error: string | null;
};

/**
 * Everything the workspace shows, kept fresh while the tab is visible, plus the
 * nudge that stops an open tab from sitting beside a worker that is due.
 *
 * The server scheduler is the clock that keeps continuous workers going when
 * nobody is watching. This hook only adds to it: when the tab sees a continuous
 * task that is due and unleased, it asks the server to run that cycle now, one
 * at a time. The server applies every gate it always does (entitlement,
 * allowance, kill switches), so a nudge can never do more than a scheduled
 * wake could.
 */
export function useSlaveWorkspace() {
  const [data, setData] = useState<WorkspaceData>({
    slaves: [],
    abilities: [],
    rosterLimit: 12,
    missions: [],
    cycles: [],
    actionRequests: [],
    loading: true,
    error: null,
  });
  const [busyMissionId, setBusyMissionId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Each load takes a ticket and only the newest ticket may publish, so a load
  // that was aborted (a remount, StrictMode's double effect) can never block or
  // overwrite the one that replaced it.
  const latestLoad = useRef(0);
  const nudging = useRef<string | null>(null);
  const blockedUntil = useRef<Map<string, number>>(new Map());
  const missionsRef = useRef<WorkMission[]>([]);

  const load = useCallback(async (signal?: AbortSignal) => {
    const ticket = ++latestLoad.current;
    try {
      const [roster, missionPayload] = await Promise.all([
        authFetch("/api/work/coworkers", { signal }),
        authFetch("/api/work/missions?limit=50&view=roster", { signal }),
      ]);
      if (signal?.aborted || ticket !== latestLoad.current) return;
      const { slaves, abilities, limit } = readSlaves(roster);
      const missions = parseMissionListPayload(missionPayload);
      missionsRef.current = missions;
      setData({
        slaves,
        abilities,
        rosterLimit: limit,
        missions,
        cycles: parseMissionCycleListPayload(missionPayload),
        actionRequests: parseMissionActionRequestListPayload(missionPayload),
        loading: false,
        error: null,
      });
      return {
        fingerprint: JSON.stringify([roster, missionPayload]),
        active: slaves.some((slave) => deriveCoworkerStatus(missions, slave.id, slave.is_default).state === "working"),
      };
    } catch (error) {
      if (signal?.aborted || ticket !== latestLoad.current) return;
      setData((current) => ({
        ...current,
        loading: false,
        error:
          error instanceof Error ? error.message : "Could not load your workers.",
      }));
    }
  }, []);

  const nudgeDueWork = useCallback(async () => {
    if (nudging.current) return;
    const now = new Date();
    const due = missionsRef.current.find(
      (mission) =>
        isDueForNudge(mission, now) &&
        (blockedUntil.current.get(mission.id) ?? 0) <= now.getTime()
    );
    if (!due) return;
    nudging.current = due.id;
    try {
      await authFetch(`/api/work/missions/${encodeURIComponent(due.id)}/run`, {
        method: "POST",
        body: JSON.stringify({ expectedVersion: due.version }),
      });
    } catch (error) {
      if (error instanceof ApiError) {
        // 409: another worker already has it. 429: an allowance is used up, so
        // stop asking until it resets rather than hammering a closed door.
        if (error.status === 429) {
          blockedUntil.current.set(due.id, Date.now() + 15 * 60_000);
          setNotice(error.message);
        } else if (error.status !== 409) {
          blockedUntil.current.set(due.id, Date.now() + 2 * 60_000);
        }
      }
    } finally {
      nudging.current = null;
      void load();
    }
  }, [load]);

  useEffect(() => {
    return startVisiblePolling({
      intervalMs: POLL_MS,
      refreshEvent: WORK_REFRESH_EVENT,
      poll: async (signal) => {
        const snapshot = await load(signal);
        if (!signal.aborted) await nudgeDueWork();
        return snapshot;
      },
    });
  }, [load, nudgeDueWork]);

  const statusOf = useCallback(
    (slave: Slave): CoworkerStatus =>
      deriveCoworkerStatus(data.missions, slave.id, slave.is_default),
    [data.missions]
  );

  const stop = useCallback(
    async (slave: Slave) => {
      const targets = stoppableMissions(data.missions, slave.id, slave.is_default);
      setNotice(null);
      for (const mission of targets) {
        setBusyMissionId(mission.id);
        try {
          await authFetch(`/api/work/missions/${encodeURIComponent(mission.id)}`, {
            method: "PATCH",
            body: JSON.stringify({ action: "pause", expectedVersion: mission.version }),
          });
        } catch (error) {
          setNotice(error instanceof Error ? error.message : "Could not stop a task.");
        }
      }
      setBusyMissionId(null);
      await load();
    },
    [data.missions, load]
  );

  const resume = useCallback(
    async (slave: Slave) => {
      const targets = resumableMissions(data.missions, slave.id, slave.is_default);
      setNotice(null);
      for (const mission of targets) {
        setBusyMissionId(mission.id);
        try {
          await authFetch(`/api/work/missions/${encodeURIComponent(mission.id)}`, {
            method: "PATCH",
            body: JSON.stringify({ action: "resume", expectedVersion: mission.version }),
          });
          blockedUntil.current.delete(mission.id);
        } catch (error) {
          setNotice(error instanceof Error ? error.message : "Could not resume a task.");
        }
      }
      setBusyMissionId(null);
      await load();
    },
    [data.missions, load]
  );

  const reviewAction = useCallback(
    async (request: WorkActionRequest, action: "approve" | "reject") => {
      setBusyMissionId(request.mission_id);
      setNotice(null);
      try {
        const payload = await authFetch(
          `/api/work/missions/${encodeURIComponent(request.mission_id)}/actions/${encodeURIComponent(request.id)}`,
          { method: "PATCH", body: JSON.stringify({ action }) }
        );
        if (!parseMissionMutationPayload(payload)) {
          throw new Error("The review returned an unexpected response.");
        }
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "Could not record your decision.");
      } finally {
        setBusyMissionId(null);
        await load();
      }
    },
    [load]
  );

  const slaveById = useMemo(
    () => new Map(data.slaves.map((slave) => [slave.id, slave])),
    [data.slaves]
  );

  return {
    ...data,
    notice,
    setNotice,
    busyMissionId,
    reload: load,
    statusOf,
    slaveById,
    stop,
    resume,
    reviewAction,
  };
}

export type SlaveWorkspace = ReturnType<typeof useSlaveWorkspace>;
