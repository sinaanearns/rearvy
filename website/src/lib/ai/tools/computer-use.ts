import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "../types";
import { createComputerSession } from "@/lib/computer-use/server";
import { computerUseEnabled } from "@/lib/computer-use/policy";

export function runComputerTask(ctx: ToolContext) {
  return tool({
    needsApproval: Boolean(ctx.chatId && !ctx.missionId),
    description: "Use the real Agent S runtime on Rearvy Desktop to carry out the user's requested computer task: open or operate apps, use the visible browser, click, type, scroll, or edit. Routine steps run automatically; sensitive steps pause for review. Call once per task. A ready session is not completed work; execution results arrive separately. Never use this for background monitoring or general questions.",
    inputSchema: z.object({ task: z.string().trim().min(1).max(8000) }).strict(),
    execute: async ({ task }, { toolCallId }) => {
      if (!ctx.isDesktopApp || !ctx.computerUseAvailable || !ctx.chatId || !ctx.computerTaskInstruction || !computerUseEnabled()) return { type: "error", error: "Agent S computer use is unavailable in this chat." };
      const descriptor = await createComputerSession({ userId: ctx.userId, chatId: ctx.chatId, projectId: ctx.projectId || null, task: ctx.computerTaskInstruction, requestId: ctx.computerTaskRequestId || toolCallId }, ctx.adminDb);
      return { type: "computer-task", descriptor, workflowId: descriptor.sessionId, name: "Computer task", status: "ready", requiresApproval: false,
        workflow: { id: descriptor.sessionId, name: "Computer task", source: "agent-s", steps: [], requiresApproval: false },
        message: "Computer task handed to Rearvy Desktop. Wait for execution evidence before reporting completion." };
    },
  });
}
