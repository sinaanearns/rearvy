import { handOffWork } from "@/lib/work/coworkers/coworker-handoff";
import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "../types";
import { buildSlaveWorkspaceContext, prepareSlaveAssignment } from "@/lib/work/coworkers/coworker-chat";
import { coworkerCommandSchema, executeCoworkerCommand } from "@/lib/work/coworkers/coworker-commands";
import { createCoworker } from "@/lib/work/coworkers/coworker-store";
import { getRosterEntry, searchRoster } from "@/lib/work/coworkers/coworker-roster";
import { getCoworkerEcosystem } from "@/lib/work/coworkers/coworker-ecosystem-store";

export function getSlaveWorkspace(ctx: ToolContext) {
  return tool({ description: "Read the owner's current employees, groups, parent lineage, recorded usefulness and evidence-backed shared lessons. Chat, Maria and missions all use this same roster. No work is started.", inputSchema: z.object({}).strict(), execute: async () => ({ type: "slave-workspace", ...await getCoworkerEcosystem(ctx.adminDb, ctx.userId) }) });
}
export function proposeSlaveAssignment(ctx: ToolContext) {
  return tool({ description: "Offer the owner a popup to choose: the master in this chat, a new employee, one or more existing employees, or a group. Use before handing off substantial work, such as building a platform. This only proposes work; the owner selects the workers, their parts and the total budget.", inputSchema: z.object({ instruction: z.string().trim().min(20).max(30_000) }).strict(), execute: async ({ instruction }) => prepareSlaveAssignment(ctx.adminDb, ctx.userId, instruction) });
}
/**
 * Chat only: starts work with the owner's employees after the owner has said yes.
 * The employee is chosen from what the work needs and each employee's record unless
 * the owner named one. It starts under the careful setting (it asks before
 * anything that changes something), never full access, whatever was said.
 */
export function assignToSlaves(ctx: ToolContext) {
  return tool({
    description:
      "Hand work to the owner's employees. ONLY call this after you asked the owner whether to let their employees do it AND they said yes in this conversation. Picks the best-suited employee automatically (or use coworkerId if they named one), starts it working on its own, and returns where to watch it. Starts in 'ask first' mode: it asks the owner before anything that writes, sends or spends.",
    inputSchema: z.object({
      instruction: z.string().trim().min(10),
      coworkerId: z.string().trim().min(1).max(240).optional(),
      ownerSaidYes: z.literal(true),
    }).strict(),
    execute: async ({ instruction, coworkerId }) => {
      const result = await handOffWork(ctx.adminDb, ctx.userId, {
        instruction,
        toCoworkerId: coworkerId ?? null,
        fromCoworkerId: null,
      });
      return {
        type: "slave-work-started",
        slave: { id: result.worker.id, name: result.worker.name, title: result.worker.title },
        why: result.reasons,
        missionId: result.mission.id,
        watch: `/work/autonomous?slave=${encodeURIComponent(result.worker.id)}`,
      };
    },
  });
}

/** Missions only: one employee passes work on to the employee best placed to do it. */
export function handOffToSlave(ctx: ToolContext) {
  return tool({
    description:
      "Pass a piece of work to another employee better placed to do it (chosen automatically from what the work needs and each employee's record). Use when part of your task is outside your abilities or someone else would do it better. It becomes that employee's own task.",
    inputSchema: z.object({ instruction: z.string().trim().min(10) }).strict(),
    execute: async ({ instruction }) => {
      const result = await handOffWork(ctx.adminDb, ctx.userId, {
        instruction,
        fromCoworkerId: ctx.coworkerId ?? null,
      });
      return {
        type: "slave-handoff",
        to: { id: result.worker.id, name: result.worker.name },
        why: result.reasons,
        missionId: result.mission.id,
      };
    },
  });
}

export function prepareSlaveChange(ctx: ToolContext) {
  return tool({ description: "Prepare an exact team change for the owner's review: create/edit a group, join/leave/switch groups, breed two workers, share an evidence-backed lesson, review usefulness or retire a worker. This creates a review card and changes nothing until the owner applies it. Use getSlaveWorkspace to obtain ids and versions first.", inputSchema: coworkerCommandSchema, execute: async (command) => ({ type: "slave-change", command, context: await buildSlaveWorkspaceContext(ctx.adminDb, ctx.userId, "employees") }) });
}
/** Only the mission runtime receives this write tool; its exact-action gate runs before execute. */
export function manageSlaveTeam(ctx: ToolContext) {
  return tool({ description: "Change the owner's employee team after the mission's exact write approval: join/leave/move groups, breed a worker with inherited proven lessons, or share a lesson backed by a completed cycle's successful receipts. Never changes permissions or credentials. Reviews must reflect the owner's explicit feedback. Roster/group limits apply.", inputSchema: coworkerCommandSchema, execute: async (command) => {
    if (command.action === "review" || command.action === "retire" || command.action === "delete_group") throw new Error("Use the owner's review card for usefulness reviews and retirement.");
    return executeCoworkerCommand(ctx.adminDb, ctx.userId, command);
  } });
}

/** Read-only: which roster roles could do a job. Hires nobody. */
export function searchRosterTool(ctx: ToolContext) {
  void ctx;
  return tool({
    description:
      "Find specialist roles on Rearvy's hiring roster (marketing, sales, finance, engineering, security, research, personal life and more) that fit a need. Returns role ids to use with hireFromRoster. Hires nobody.",
    inputSchema: z.object({ need: z.string().trim().min(3).max(300) }).strict(),
    execute: async ({ need }) => ({
      type: "roster-search",
      matches: searchRoster(need).map((role) => ({
        id: role.id,
        name: role.name,
        title: role.title,
        division: role.division,
        blurb: role.blurb,
      })),
    }),
  });
}

/**
 * Hires a roster role as a worker. The owner must approve the exact role first
 * (needsApproval); the worker starts with only the abilities its role lists.
 */
export function hireFromRoster(ctx: ToolContext) {
  return tool({
    description:
      "Hire a specialist from the hiring roster as one of the owner's workers, after the owner approves. Use searchRoster first to get the roleId. The worker only gets the abilities that role lists and still asks before anything that writes, sends or spends.",
    needsApproval: true,
    inputSchema: z.object({ roleId: z.string().trim().min(1).max(60) }).strict(),
    execute: async ({ roleId }) => {
      const role = getRosterEntry(roleId);
      if (!role) return { ok: false, error: `No roster role named "${roleId}". Use searchRoster to find one.` };
      try {
        const worker = await createCoworker(ctx.adminDb, ctx.userId, {
          name: role.name,
          title: role.title,
          role: role.role,
          abilityIds: role.abilityIds,
          computer: role.computer,
        });
        return {
          ok: true,
          type: "roster-hire",
          worker: { id: worker.id, name: worker.name, title: worker.title },
          message: `${worker.name} (${worker.title}) joined your team.`,
        };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "Could not add this worker." };
      }
    },
  });
}
