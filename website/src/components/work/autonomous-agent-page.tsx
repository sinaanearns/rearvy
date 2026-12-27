"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Bot, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { MissionActionApprovalQueue } from "@/components/work/mission-action-approval-queue";
import { AgentNotificationControl } from "@/components/work/agent-notification-control";
import { MissionList } from "@/components/work/mission-list";
import { MissionSetupFormComponent } from "@/components/work/mission-setup-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { WorkActionRequest, WorkMission } from "@/lib/firebase/schema";
import { getIdToken } from "@/lib/firebase/auth";
import {
  parseMissionSetupCatalog,
  type MissionSetupCatalog,
} from "@/lib/work/mission-catalog";
import { missionBelongsTo } from "@/lib/work/coworkers/coworker-status";
import {
  buildMissionCreatePayload,
  createMissionSetupFormFromMission,
  parseMissionActionRequestListPayload,
  parseMissionCycleListPayload,
  parseMissionListPayload,
  parseMissionMutationPayload,
  parseMissionPlanListPayload,
  type MissionSetupForm,
} from "@/lib/work/mission-client";
import type { WorkMissionPlan } from "@/lib/work/mission-plan";
import type { WorkMissionCycle } from "@/lib/work/mission-runtime-contracts";
import type { WorkMissionControlAction } from "@/lib/work/mission-store";

const EMPTY_CATALOG: MissionSetupCatalog = {
  projects: [],
  memories: [],
  profileSkills: [],
  mcpServers: [],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function readJsonRecord(response: Response) {
  try {
    const payload: unknown = await response.json();
    return isRecord(payload) ? payload : {};
  } catch {
    return {};
  }
}

function responseError(payload: Record<string, unknown>, fallback: string) {
  return typeof payload.error === "string" && payload.error.trim()
    ? payload.error.trim()
    : fallback;
}

function latestCycleMap(cycles: WorkMissionCycle[]) {
  const result: Record<string, WorkMissionCycle | undefined> = {};
  for (const cycle of cycles) {
    if (!result[cycle.mission_id]) result[cycle.mission_id] = cycle;
  }
  return result;
}

function MissionLoadingState() {
  return (
    <div className="grid gap-4 xl:grid-cols-2" aria-label="Loading missions">
      {[0, 1].map((item) => (
        <Card key={item} className="rounded-[8px] border-border/80 shadow-sm">
          <CardContent className="space-y-4 p-5">
            <div className="flex justify-between gap-4">
              <Skeleton className="h-5 w-44" />
              <Skeleton className="h-5 w-16" />
            </div>
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-20 w-full" />
            <div className="grid grid-cols-2 gap-3">
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/**
 * Tasks and routines: the full set of controls for the work your workers are
 * on. Plans, schedules, ceilings, approvals and receipts live here, and every
 * task is one of the mission engine's missions. With a `coworker`, the view is
 * narrowed to that worker and new tasks are filed under it.
 */
export function AutonomousAgentPage({
  coworker = null,
}: {
  coworker?: { id: string; name: string; isDefault: boolean } | null;
} = {}) {
  const [allMissions, setMissions] = useState<WorkMission[]>([]);
  const [plans, setPlans] = useState<Record<string, WorkMissionPlan | undefined>>(
    {}
  );
  const [latestCycles, setLatestCycles] = useState<
    Record<string, WorkMissionCycle | undefined>
  >({});
  const [allActionRequests, setPendingActionRequests] = useState<
    WorkActionRequest[]
  >([]);
  const missions = useMemo(
    () =>
      coworker
        ? allMissions.filter((mission) =>
            missionBelongsTo(mission, coworker.id, coworker.isDefault)
          )
        : allMissions,
    [allMissions, coworker]
  );
  const pendingActionRequests = useMemo(
    () =>
      allActionRequests.filter((request) =>
        missions.some((mission) => mission.id === request.mission_id)
      ),
    [allActionRequests, missions]
  );
  const [catalog, setCatalog] = useState<MissionSetupCatalog>(EMPTY_CATALOG);
  const [timezone, setTimezone] = useState("UTC");
  const [showForm, setShowForm] = useState(false);
  const [editingMission, setEditingMission] = useState<WorkMission | null>(null);
  const [formRevision, setFormRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyMissionId, setBusyMissionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [catalogNotice, setCatalogNotice] = useState<string | null>(null);

  const authFetch = useCallback(async (url: string, init?: RequestInit) => {
    const token = await getIdToken();
    if (!token) throw new Error("Sign in to manage autonomous missions.");

    const headers = new Headers(init?.headers);
    headers.set("Authorization", `Bearer ${token}`);
    if (typeof window !== "undefined" && window.electron) {
      headers.set("x-rearvy-desktop", "1");
    }
    if (init?.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const response = await fetch(url, {
      ...init,
      headers,
      cache: "no-store",
    });
    const payload = await readJsonRecord(response);
    if (!response.ok) {
      throw new Error(
        responseError(payload, `Request failed (${response.status}).`)
      );
    }
    return payload;
  }, []);

  const applyMissionSnapshot = useCallback((payload: Record<string, unknown>) => {
    setMissions(parseMissionListPayload(payload));
    setPlans(
      Object.fromEntries(
        parseMissionPlanListPayload(payload).map((plan) => [plan.mission_id, plan])
      )
    );
    const cycles = parseMissionCycleListPayload(payload);
    setLatestCycles(latestCycleMap(cycles));
    setPendingActionRequests(parseMissionActionRequestListPayload(payload));
  }, []);

  const loadData = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      setCatalogNotice(null);

      const requests = [
        authFetch("/api/work/missions?limit=50", { signal }),
        authFetch("/api/dashboard/projects", { signal }),
        authFetch("/api/work/memory/search?limit=100", { signal }),
        authFetch("/api/dashboard/profile", { signal }),
        authFetch("/api/work/skills", { signal }),
      ] as const;

      try {
        const [missionResult, projectResult, memoryResult, profileResult, skillResult] =
          await Promise.allSettled(requests);
        if (signal?.aborted) return;

        if (missionResult.status === "rejected") {
          throw missionResult.reason;
        }

        applyMissionSnapshot(missionResult.value);
        const optionalResults = [
          projectResult,
          memoryResult,
          profileResult,
          skillResult,
        ];
        const unavailableCount = optionalResults.filter(
          (result) => result.status === "rejected"
        ).length;
        const setup = parseMissionSetupCatalog({
          projects:
            projectResult.status === "fulfilled" ? projectResult.value : {},
          memories:
            memoryResult.status === "fulfilled" ? memoryResult.value : {},
          profile:
            profileResult.status === "fulfilled" ? profileResult.value : {},
          skills: skillResult.status === "fulfilled" ? skillResult.value : {},
        });
        setCatalog(setup.catalog);
        setTimezone(setup.timezone);
        if (unavailableCount > 0) {
          setCatalogNotice(
            "Some optional knowledge or capability choices could not be loaded. They remain unselected and receive no access."
          );
        }
      } catch (loadError) {
        if (signal?.aborted) return;
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Failed to load autonomous missions."
        );
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [authFetch, applyMissionSnapshot]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadData(controller.signal);
    return () => controller.abort();
  }, [loadData]);

  // Keep task controls and exact approval cards current while the agent works
  // in another scheduler invocation or on another device.
  useEffect(() => {
    let active = true;
    let inFlight = false;
    const refresh = async () => {
      if (document.visibilityState !== "visible" || inFlight || busyMissionId || saving) return;
      inFlight = true;
      try {
        const payload = await authFetch("/api/work/missions?limit=50");
        if (active) applyMissionSnapshot(payload);
      } catch {
        // The visible refresh control remains available if a poll fails.
      } finally {
        inFlight = false;
      }
    };
    const interval = window.setInterval(() => void refresh(), 20_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [authFetch, applyMissionSnapshot, busyMissionId, saving]);

  async function createMission(form: MissionSetupForm) {
    setSaving(true);
    try {
      const payload = await authFetch("/api/work/missions", {
        method: "POST",
        body: JSON.stringify({
          ...buildMissionCreatePayload(form),
          ...(coworker ? { coworkerId: coworker.id } : {}),
        }),
      });
      const [created] = parseMissionListPayload({ missions: [payload.mission] });
      if (!created) {
        throw new Error("The mission was saved but returned an invalid record.");
      }
      setMissions((current) => [
        created,
        ...current.filter((mission) => mission.id !== created.id),
      ]);
      setPlans((current) => {
        const next = { ...current };
        delete next[created.id];
        return next;
      });
      setShowForm(false);
      setEditingMission(null);
      toast.success("Draft mission saved. No tools were run.");
    } catch (createError) {
      toast.error(
        createError instanceof Error
          ? createError.message
          : "Mission creation failed."
      );
    } finally {
      setSaving(false);
    }
  }

  async function updateMission(form: MissionSetupForm) {
    if (!editingMission) return;
    setSaving(true);
    setBusyMissionId(editingMission.id);
    try {
      const payload = await authFetch(
        `/api/work/missions/${encodeURIComponent(editingMission.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            action: "update_contract",
            expectedVersion: editingMission.version,
            contract: buildMissionCreatePayload(form),
          }),
        }
      );
      const [updated] = parseMissionListPayload({ missions: [payload.mission] });
      if (!updated) {
        throw new Error("Mission editing returned an invalid record.");
      }
      setMissions((current) =>
        current.map((mission) =>
          mission.id === updated.id ? updated : mission
        )
      );
      setPlans((current) => {
        const next = { ...current };
        delete next[updated.id];
        return next;
      });
      setShowForm(false);
      setEditingMission(null);
      toast.success(
        "Mission updated. Its previous plan and active lease were invalidated."
      );
    } catch (updateError) {
      toast.error(
        updateError instanceof Error
          ? updateError.message
          : "Mission editing failed."
      );
    } finally {
      setSaving(false);
      setBusyMissionId(null);
    }
  }

  function openCreateMission() {
    setEditingMission(null);
    setFormRevision((current) => current + 1);
    setShowForm(true);
  }

  function openEditMission(mission: WorkMission) {
    setEditingMission(mission);
    setShowForm(true);
  }

  function closeMissionForm() {
    setShowForm(false);
    setEditingMission(null);
  }

  async function generatePlan(mission: WorkMission) {
    setBusyMissionId(mission.id);
    try {
      const payload = await authFetch(
        `/api/work/missions/${encodeURIComponent(mission.id)}/plan`,
        {
          method: "POST",
          body: JSON.stringify({
            action: "generate",
            expectedVersion: mission.version,
          }),
        }
      );
      const parsed = parseMissionMutationPayload(payload);
      if (!parsed?.plan) {
        throw new Error("Mission planning returned an invalid record.");
      }
      setMissions((current) =>
        current.map((candidate) =>
          candidate.id === parsed.mission.id ? parsed.mission : candidate
        )
      );
      setPlans((current) => ({
        ...current,
        [parsed.mission.id]: parsed.plan ?? undefined,
      }));
      setError(null);
      toast.success("Plan is ready for review.");
    } catch (planError) {
      toast.error(
        planError instanceof Error
          ? planError.message
          : "Mission planning failed."
      );
    } finally {
      setBusyMissionId(null);
    }
  }

  async function reviewPlan(
    mission: WorkMission,
    plan: WorkMissionPlan,
    action: "approve" | "reject"
  ) {
    setBusyMissionId(mission.id);
    try {
      const payload = await authFetch(
        `/api/work/missions/${encodeURIComponent(mission.id)}/plan`,
        {
          method: "PATCH",
          body: JSON.stringify({
            action,
            planId: plan.id,
            expectedVersion: mission.version,
          }),
        }
      );
      const parsed = parseMissionMutationPayload(payload);
      if (!parsed?.plan) throw new Error("Plan review returned an invalid record.");
      setMissions((current) =>
        current.map((candidate) =>
          candidate.id === parsed.mission.id ? parsed.mission : candidate
        )
      );
      setPlans((current) => ({
        ...current,
        [parsed.mission.id]: parsed.plan ?? undefined,
      }));
      toast.success(
        action === "approve"
          ? "Plan approved. The mission is active."
          : "Plan rejected. The mission is back in draft."
      );
    } catch (reviewError) {
      toast.error(
        reviewError instanceof Error
          ? reviewError.message
          : "Plan review failed."
      );
    } finally {
      setBusyMissionId(null);
    }
  }

  async function controlMission(
    mission: WorkMission,
    action: WorkMissionControlAction
  ) {
    setBusyMissionId(mission.id);
    try {
      const payload = await authFetch(
        `/api/work/missions/${encodeURIComponent(mission.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ action, expectedVersion: mission.version }),
        }
      );
      const [updated] = parseMissionListPayload({ missions: [payload.mission] });
      if (!updated) throw new Error("Mission update returned an invalid record.");
      setMissions((current) =>
        current.map((candidate) =>
          candidate.id === updated.id ? updated : candidate
        )
      );
      toast.success(
        action === "pause"
          ? "Mission paused."
          : action === "resume"
            ? "Mission resumed."
            : "Mission canceled."
      );
    } catch (controlError) {
      toast.error(
        controlError instanceof Error
          ? controlError.message
          : "Mission update failed."
      );
    } finally {
      setBusyMissionId(null);
    }
  }

  /**
   * Turns unattended running on or off.
   *
   * Authorizing echoes back the ceilings this client is currently showing. The
   * server compares them against the mission's live budget and refuses if they
   * differ, so a stale screen can never grant authority over numbers the user
   * never actually saw.
   */
  async function setMissionAutopilot(
    mission: WorkMission,
    action: "authorize_autopilot" | "revoke_autopilot"
  ) {
    setBusyMissionId(mission.id);
    try {
      const payload = await authFetch(
        `/api/work/missions/${encodeURIComponent(mission.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify(
            action === "authorize_autopilot"
              ? {
                  action,
                  expectedVersion: mission.version,
                  acknowledgedModelCostLimitCents:
                    mission.budget.model_cost_limit_cents,
                  acknowledgedExternalSpendLimitCents:
                    mission.budget.external_spend_limit_cents,
                  // The authorize dialog has just told the owner what full
                  // access means; confirming it is the consent.
                  ...(mission.access_level === "full"
                    ? { acknowledgedFullAccess: true }
                    : {}),
                }
              : { action, expectedVersion: mission.version }
          ),
        }
      );
      const [updated] = parseMissionListPayload({ missions: [payload.mission] });
      if (!updated) throw new Error("Mission update returned an invalid record.");
      setMissions((current) =>
        current.map((candidate) =>
          candidate.id === updated.id ? updated : candidate
        )
      );
      toast.success(
        action === "authorize_autopilot"
          ? "Autopilot authorized. The mission keeps working between check-ins until the budget runs out or you revoke it; anything that writes, publishes, or spends still waits for your approval."
          : "Autopilot revoked. Any cycle in flight was stopped."
      );
    } catch (autopilotError) {
      toast.error(
        autopilotError instanceof Error
          ? autopilotError.message
          : "Failed to update autopilot authorization."
      );
    } finally {
      setBusyMissionId(null);
    }
  }

  async function deleteMission(mission: WorkMission) {
    setBusyMissionId(mission.id);
    try {
      try {
        await authFetch(`/api/work/missions/${encodeURIComponent(mission.id)}`, {
          method: "DELETE",
        });
      } catch (requestError) {
        // A 404 means the mission is already gone (deleted elsewhere, or this
        // list is stale). The user's intent is satisfied either way, so drop it
        // from the view instead of showing an error for a mission that no
        // longer exists.
        const alreadyGone =
          requestError instanceof Error &&
          /\(404\)|not found/i.test(requestError.message);
        if (!alreadyGone) throw requestError;
      }
      setMissions((current) =>
        current.filter((candidate) => candidate.id !== mission.id)
      );
      setPlans((current) => {
        const next = { ...current };
        delete next[mission.id];
        return next;
      });
      setLatestCycles((current) => {
        const next = { ...current };
        delete next[mission.id];
        return next;
      });
      setPendingActionRequests((current) =>
        current.filter((candidate) => candidate.mission_id !== mission.id)
      );
      toast.success("Mission deleted.");
    } catch (deleteError) {
      toast.error(
        deleteError instanceof Error
          ? deleteError.message
          : "Mission deletion failed."
      );
    } finally {
      setBusyMissionId(null);
    }
  }

  async function runMission(mission: WorkMission) {
    setBusyMissionId(mission.id);
    try {
      const payload = await authFetch(
        `/api/work/missions/${encodeURIComponent(mission.id)}/run`,
        {
          method: "POST",
          body: JSON.stringify({ expectedVersion: mission.version }),
        }
      );
      const parsed = parseMissionMutationPayload(payload);
      if (!parsed) throw new Error("Mission cycle returned an invalid record.");
      const [cycle] = parseMissionCycleListPayload({ cycles: [payload.cycle] });
      if (!cycle) throw new Error("Mission cycle returned invalid evidence state.");
      setMissions((current) =>
        current.map((candidate) =>
          candidate.id === parsed.mission.id ? parsed.mission : candidate
        )
      );
      setLatestCycles((current) => ({
        ...current,
        [parsed.mission.id]: cycle,
      }));
      toast.success(
        cycle.status === "awaiting_action_approval"
          ? "Mission paused for your exact action approval."
          : "Mission cycle completed. Review retained evidence and progress."
      );
    } catch (runError) {
      toast.error(
        runError instanceof Error ? runError.message : "Mission cycle failed."
      );
    } finally {
      setBusyMissionId(null);
    }
  }

  async function reviewActionRequest(
    request: WorkActionRequest,
    action: "approve" | "reject"
  ) {
    setBusyMissionId(request.mission_id);
    try {
      const payload = await authFetch(
        `/api/work/missions/${encodeURIComponent(request.mission_id)}/actions/${encodeURIComponent(request.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ action }),
        }
      );
      const parsed = parseMissionMutationPayload(payload);
      const [cycle] = parseMissionCycleListPayload({ cycles: [payload.cycle] });
      if (!parsed || !cycle) {
        throw new Error("Action review returned invalid mission evidence.");
      }
      setMissions((current) =>
        current.map((candidate) =>
          candidate.id === parsed.mission.id ? parsed.mission : candidate
        )
      );
      setLatestCycles((current) => ({
        ...current,
        [parsed.mission.id]: cycle,
      }));
      setPendingActionRequests((current) =>
        current.filter((candidate) => candidate.id !== request.id)
      );
      toast.success(
        action === "approve"
          ? "Action approved. Rearvy resumed from that exact action."
          : "Action rejected. The mission stopped at that action."
      );
      await loadData();
    } catch (reviewError) {
      toast.error(
        reviewError instanceof Error
          ? reviewError.message
          : "Action review failed."
      );
    } finally {
      setBusyMissionId(null);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 pb-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[8px] border bg-card shadow-sm">
            <Bot className="h-5 w-5" aria-hidden />
          </span>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              Tasks &amp; routines
            </h1>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
              {coworker
                ? `Everything ${coworker.name} is working on: plans, schedules, limits and approvals.`
                : "Everything your workers are working on: plans, schedules, limits and approvals."}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Refresh tasks"
            onClick={() => void loadData()}
            disabled={loading}
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
              aria-hidden
            />
          </Button>
          <Button
            type="button"
            onClick={() =>
              showForm ? closeMissionForm() : openCreateMission()
            }
            disabled={loading}
          >
            <Plus className="h-4 w-4" aria-hidden />
            {showForm ? "Close form" : "New task"}
          </Button>
        </div>
      </div>

      <AgentNotificationControl authFetch={authFetch} />

      {error ? (
        <div
          role="alert"
          className="rounded-[8px] border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      ) : null}
      {catalogNotice ? (
        <div className="rounded-[8px] border border-border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
          {catalogNotice}
        </div>
      ) : null}

      {showForm && !loading ? (
        <div>
          <MissionSetupFormComponent
            key={
              editingMission
                ? `edit-${editingMission.id}-${editingMission.version}`
                : `create-${formRevision}`
            }
            catalog={catalog}
            defaultTimezone={timezone}
            initialForm={
              editingMission
                ? createMissionSetupFormFromMission(editingMission)
                : undefined
            }
            mode={editingMission ? "edit" : "create"}
            saving={saving}
            showCancel
            onCancel={closeMissionForm}
            onSubmit={editingMission ? updateMission : createMission}
          />
        </div>
      ) : null}

      {!loading ? (
        <MissionActionApprovalQueue
          actionRequests={pendingActionRequests}
          missions={missions}
          busyMissionId={busyMissionId}
          onReview={reviewActionRequest}
        />
      ) : null}

      <section className="space-y-3" aria-labelledby="autonomous-missions-heading">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 id="autonomous-missions-heading" className="text-base font-semibold">
              Tasks
            </h2>
            <p className="text-xs text-muted-foreground">
              Outcomes and verified progress stay separate from estimates.
            </p>
          </div>
        </div>
        {loading ? (
          <MissionLoadingState />
        ) : error && missions.length === 0 ? (
          <Card className="rounded-[8px] border-dashed shadow-sm">
            <CardContent className="flex min-h-40 flex-col items-center justify-center gap-3 p-6 text-center">
              <p className="text-sm text-muted-foreground">
                Missions are unavailable right now.
              </p>
              <Button type="button" variant="outline" onClick={() => void loadData()}>
                Try again
              </Button>
            </CardContent>
          </Card>
        ) : (
          <MissionList
            missions={missions}
            plans={plans}
            latestCycles={latestCycles}
            busyMissionId={busyMissionId}
            onControl={controlMission}
            onCreate={openCreateMission}
            onDelete={deleteMission}
            onEdit={openEditMission}
            onGeneratePlan={generatePlan}
            onRunMission={runMission}
            onReviewPlan={reviewPlan}
            onSetAutopilot={setMissionAutopilot}
          />
        )}
      </section>
    </div>
  );
}
