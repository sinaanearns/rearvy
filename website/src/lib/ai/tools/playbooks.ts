import { tool } from "ai";
import { z } from "zod";

import { draftPlaybookFromWork, loadWorkedActions } from "@/lib/playbooks/from-work";
import { PlaybookError, listPlaybooks, savePlaybook } from "@/lib/playbooks/playbooks";
import { soloTenant } from "@/lib/tenancy/context";
import type { ToolContext } from "../types";

const tenantOf = (ctx: ToolContext) => ctx.tenant ?? soloTenant(ctx.userId);

/**
 * "Teach by telling": the owner or an employee explains how a job is done here, and every worker can find it the
 * next time the situation comes up. Stored as company knowledge, so it can be edited, shared or deleted in
 * Settings, Knowledge.
 */
export function teachPlaybookTool(ctx: ToolContext) {
  return tool({
    description:
      "Save how this business does a job, so every worker does it the same way next time. Use when the person explains a procedure or preference ('when a client asks for a refund I first check the order, offer a replacement, and only refund within 30 days', 'this is how I reply to leads', 'always do X before Y'). Write the steps in their order and in their words; include what to never do and when to ask a person if they said so. Do not use for one-off tasks, single facts (use setCompanyFact) or secrets.",
    inputSchema: z.object({
      title: z.string().min(3).max(120).describe("Short name, e.g. 'Handling a refund request'."),
      whenToUse: z.string().min(3).max(400).describe("The situation this applies to."),
      steps: z.array(z.string().min(2).max(300)).min(1).max(20).describe("The steps in order."),
      never: z.array(z.string().min(2).max(200)).max(10).optional(),
      askAPersonWhen: z.string().max(300).optional().describe("When a worker must stop and ask a person."),
      visibility: z.enum(["owner", "staff", "public"]).optional().describe("Who may read it: staff (default) or owner-only. Leave out unless they say."),
    }),
    execute: async (input) => {
      try {
        const saved = await savePlaybook(ctx.adminDb, tenantOf(ctx), input, { taughtBy: ctx.userId });
        return { ok: true as const, ...saved, instruction: "Tell them in one line that it is saved and that workers will follow it; they can edit or delete it in Settings, Knowledge." };
      } catch (error) {
        if (error instanceof PlaybookError || (error instanceof Error && /visibility/.test(error.message))) return { ok: false as const, error: error.message };
        throw error;
      }
    },
  });
}

export function listPlaybooksTool(ctx: ToolContext) {
  return tool({
    description: "List the playbooks (how this business does its jobs) the person may see, when they ask what you have been taught.",
    inputSchema: z.object({}),
    execute: async () => {
      const playbooks = await listPlaybooks(ctx.adminDb, tenantOf(ctx));
      return { count: playbooks.length, playbooks };
    },
  });
}

export function suggestPlaybookFromTaskTool(ctx: ToolContext) {
  return tool({
    description:
      "Draft a playbook from a task that finished well, so the next worker repeats it. Pass the task's id. It returns a draft (title, when to use, steps) or says there is not enough to learn from. Show the draft to the owner; save it with teachPlaybook only after they agree (they may edit the steps first).",
    inputSchema: z.object({ missionId: z.string().min(1).max(200) }),
    execute: async ({ missionId }) => {
      const worked = await loadWorkedActions(ctx.adminDb, ctx.userId, missionId);
      if (!worked) return { ok: false as const, error: "No finished run of that task was found." };
      const draft = draftPlaybookFromWork(worked.title, worked.actions);
      return draft ? { ok: true as const, draft } : { ok: false as const, error: "That task did not have enough steps to learn from." };
    },
  });
}
