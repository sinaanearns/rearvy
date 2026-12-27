import { tool } from "ai";
import { z } from "zod";
import { createServerLogger } from "@/lib/server-logger";
import type { ToolContext } from "../types";
import { COLLECTIONS, type WorkMission } from "@/lib/firebase/schema";
import {
  normalizeWorkMissionCreateInput,
} from "@/lib/work/missions";
import { normalizeMissionPlanProposal, type WorkMissionPlan } from "@/lib/work/mission-plan";
import { getMissionPlanDocumentId } from "@/lib/work/mission-plan-store";
import { provisionApprovedWorkMission } from "@/lib/work/mission-store";
import { queueManualMissionCycle } from "@/lib/work/mission-scheduler";
import { runMissionCycle } from "@/lib/work/mission-runtime";

const log = createServerLogger("ScheduleMonitorTool");

export const SCHEDULE_FREQUENCY_PRESETS = {
  hourly: { intervalMinutes: 60, label: "Hourly" },
  daily: { intervalMinutes: 1440, label: "Daily" },
  weekdays: { intervalMinutes: 1440, label: "Weekdays" },
  weekly: { intervalMinutes: 10080, label: "Weekly" },
} as const;

export type ScheduleFrequencyKey = keyof typeof SCHEDULE_FREQUENCY_PRESETS;

export const ScheduleMonitorInputSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, "Title must contain at least 3 characters")
    .max(160, "Title is too long"),
  objective: z
    .string()
    .trim()
    .min(20, "Objective must contain at least 20 characters")
    .max(4000)
    .optional(),
  category: z
    .enum([
      "web_watch",
      "store_audit",
      "financial_signal",
      "social_growth",
      "system_health",
      "custom",
    ])
    .default("web_watch"),
  target: z.string().trim().max(500).optional(),
  frequency: z
    .enum(["hourly", "daily", "weekdays", "weekly", "custom"])
    .default("daily"),
  intervalMinutes: z.number().int().min(15).max(10080).optional(),
  condition: z
    .string()
    .trim()
    .max(500)
    .optional(),
  channels: z
    .array(z.string().trim())
    .default(["notifications", "chat"]),
  immediateRun: z.boolean().default(false),
});

export type ScheduleMonitorInput = z.infer<typeof ScheduleMonitorInputSchema>;

export type ScheduleMonitorOutput = {
  scheduled: boolean;
  missionId: string;
  planId: string;
  title: string;
  objective: string;
  category: string;
  target?: string;
  frequency: string;
  intervalMinutes: number;
  cadenceLabel: string;
  condition?: string;
  channels: string[];
  status: "active" | "paused" | "awaiting_plan_approval";
  version: number;
  nextWakeAt: string | null;
  summary: string;
  executedImmediately?: boolean;
};

export function resolveIntervalMinutes(
  frequency: string,
  customInterval?: number
): { intervalMinutes: number; cadenceLabel: string } {
  if (customInterval && customInterval >= 15 && customInterval <= 10080) {
    if (customInterval < 60) {
      return { intervalMinutes: customInterval, cadenceLabel: `Every ${customInterval}m` };
    }
    if (customInterval === 60) {
      return { intervalMinutes: 60, cadenceLabel: "Hourly" };
    }
    if (customInterval % 1440 === 0) {
      const days = customInterval / 1440;
      return { intervalMinutes: customInterval, cadenceLabel: days === 1 ? "Daily" : `Every ${days} days` };
    }
    if (customInterval % 60 === 0) {
      const hours = customInterval / 60;
      return { intervalMinutes: customInterval, cadenceLabel: `Every ${hours}h` };
    }
    return { intervalMinutes: customInterval, cadenceLabel: `Every ${customInterval}m` };
  }

  if (frequency in SCHEDULE_FREQUENCY_PRESETS) {
    const preset = SCHEDULE_FREQUENCY_PRESETS[frequency as ScheduleFrequencyKey];
    return {
      intervalMinutes: preset.intervalMinutes,
      cadenceLabel: preset.label,
    };
  }

  return { intervalMinutes: 1440, cadenceLabel: "Daily" };
}

export function buildDefaultObjective(params: {
  title: string;
  target?: string;
  condition?: string;
  frequency: string;
}): string {
  const targetClause = params.target ? ` on target "${params.target}"` : "";
  const conditionClause = params.condition
    ? ` and notify if condition is met: "${params.condition}".`
    : " and keep an updated audit log of observations.";
  return `Autonomous scheduled monitor for "${params.title}"${targetClause}. Execute recurring inspection cycle (${params.frequency})${conditionClause}`;
}

export function scheduleMonitor(ctx: ToolContext) {
  return tool({
    description:
      "Schedule an autonomous recurring monitor or business mission (e.g. competitor pricing watch, daily revenue & inventory audit, crypto breakout signal, SEO ranking tracker, or system health check). Automatically provisions an active Work OS mission with recurring cycles and proactive alert routing.",
    inputSchema: ScheduleMonitorInputSchema,
    execute: async (input): Promise<ScheduleMonitorOutput> => {
      const {
        title,
        category = "web_watch",
        target,
        frequency = "daily",
        intervalMinutes: customInterval,
        condition,
        channels = ["notifications", "chat"],
        immediateRun = false,
      } = input;

      const { intervalMinutes, cadenceLabel } = resolveIntervalMinutes(
        frequency,
        customInterval
      );

      const objective =
        input.objective && input.objective.trim().length >= 20
          ? input.objective.trim()
          : buildDefaultObjective({ title, target, condition, frequency });

      const now = new Date().toISOString();
      const nextWakeDate = new Date(Date.now() + intervalMinutes * 60 * 1000);
      const nextWakeAt = immediateRun ? now : nextWakeDate.toISOString();

      try {
        const missionRef = ctx.adminDb.collection(COLLECTIONS.WORK_MISSIONS).doc();
        const missionId = missionRef.id;

        const normalizedInput = normalizeWorkMissionCreateInput(
          {
            title,
            objective,
            objectiveMode: "adaptive",
            successMetrics: [],
            schedule: {
              mode: "interval",
              intervalMinutes,
              timezone: "UTC",
            },
            capabilityScope: {
              abilityIds: ["browser-operator", "documents"],
              toolNames: ["searchWeb", "fetchWebPage"],
              localFolderIds: [],
            },
          },
          {
            userId: ctx.userId,
            tenantId: ctx.userId,
            now,
          }
        );

        const draftMission: WorkMission = {
          id: missionId,
          ...normalizedInput,
        };

        const planId = getMissionPlanDocumentId(missionId, 1);
        const planProposal = normalizeMissionPlanProposal(
          draftMission,
          {
            missionId,
            contractVersion: 1,
            confirmedSkills: [],
            items: [],
            missingSourceIds: [],
          },
          {
            summary: `Scheduled recurring ${cadenceLabel.toLowerCase()} monitor for ${title}.`,
            assumptions: [
              "Runs with read-only inspection authority.",
              condition ? `Alert threshold: ${condition}` : "Log state changes and deliver summaries.",
            ],
            confidenceScore: 0.95,
            actions: [
              {
                id: "inspect_target",
                title: `Inspect ${target || title}`,
                rationale: "Collect updated data points and evaluate delta conditions.",
                capabilityId: "browser-operator",
                toolName: "searchWeb",
                risk: "read",
                parameters: { query: target || title },
                expectedOutcome: "Fresh data payload for delta evaluation.",
                verification: "action_receipt",
                evidenceIds: ["mission_contract"],
                estimatedModelCostCents: 1,
                externalSpendCents: 0,
              },
            ],
            nextWakeMinutes: intervalMinutes,
          },
          { planId, now }
        );

        const approvedPlan: WorkMissionPlan = {
          ...planProposal,
          status: "approved",
          approved_at: now,
          approved_by_user_id: ctx.userId,
          updated_at: now,
        };

        const activeMission: WorkMission = {
          ...draftMission,
          status: "active",
          approved_plan_version: 1,
          next_wake_at: nextWakeAt,
          updated_at: now,
        };

        // Same entitlement, task cap, and schedule allowance as a task created
        // through the API; a chat request is not a quieter way in.
        await provisionApprovedWorkMission(
          ctx.adminDb,
          ctx.userId,
          { mission: activeMission, plan: approvedPlan },
          { now }
        );

        let executedImmediately = false;
        if (immediateRun) {
          try {
            const claim = await queueManualMissionCycle(
              ctx.adminDb,
              ctx.userId,
              missionId,
              1
            );
            if (claim) {
              await runMissionCycle(ctx.adminDb, {
                missionId: claim.mission.id,
                cycleId: claim.cycle.id,
                workerId: claim.cycle.worker_id,
                isDesktopApp: ctx.isDesktopApp,
              });
              executedImmediately = true;
            }
          } catch (runErr) {
            log.warn("Immediate cycle execution deferred to background:", runErr);
          }
        }

        return {
          scheduled: true,
          missionId,
          planId,
          title,
          objective,
          category,
          target,
          frequency,
          intervalMinutes,
          cadenceLabel,
          condition,
          channels,
          status: "active",
          version: 1,
          nextWakeAt,
          summary: `Scheduled ${cadenceLabel.toLowerCase()} monitor: "${title}"${target ? ` for ${target}` : ""}. Rearvy will autonomously inspect on cadence and notify you if changes occur.`,
          executedImmediately,
        };
      } catch (error) {
        log.error("Failed to create scheduled monitor mission:", error);
        throw error;
      }
    },
  });
}
