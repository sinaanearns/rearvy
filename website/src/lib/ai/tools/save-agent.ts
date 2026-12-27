import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "../types";
import { createCoworker } from "@/lib/work/coworkers/coworker-store";
import { CoworkerValidationError, COWORKER_ROLE_MAX } from "@/lib/work/coworkers/coworker-model";
import { BUILT_IN_ABILITY_TOOL_NAMES } from "@/lib/work/abilities";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("SaveAgentTool");

const abilityIds = Object.keys(BUILT_IN_ABILITY_TOOL_NAMES) as [string, ...string[]];

/**
 * Turns a conversation that worked into a reusable agent: a worker on the
 * owner's roster with standing instructions, so the same job never has to be
 * re-explained. It stops at the chat approval card first, because it adds a
 * worker the owner will see and can run. The role only shapes how the worker
 * approaches its job; it can never widen its tools or skip an approval.
 */
export function saveChatAsAgent(ctx: ToolContext) {
  return tool({
    description:
      "Save what the owner just got done in this chat as a reusable agent on their roster. Write the role as standing instructions for a future run: the goal, the steps that worked, the inputs it should ask for, the output format, and any rules the owner gave (voice, thresholds, what needs sign-off). Do not copy secrets, personal data or one-off details. Only call this when the owner asked to save it or agreed to your offer; they confirm on a card before anything is created.",
    inputSchema: z.object({
      name: z.string().trim().min(1).max(60).describe("A short name, e.g. 'Quote responder'."),
      title: z.string().trim().max(80).optional().describe("Job title shown beside the name, e.g. 'Sales assistant'."),
      role: z.string().trim().min(40).max(COWORKER_ROLE_MAX).describe("Standing instructions for every future run."),
      abilityIds: z.array(z.enum(abilityIds)).max(12).optional().describe("Abilities it may use. Omit to allow every ability the owner has."),
      requestedAction: z
        .string()
        .min(12)
        .max(400)
        .describe("One plain sentence the owner reads on the card: what agent will be added and what it will do."),
    }),
    needsApproval: true,
    execute: async ({ name, title, role, abilityIds: abilities }) => {
      try {
        const worker = await createCoworker(ctx.adminDb, ctx.userId, { name, title: title ?? "", role, abilityIds: abilities ?? null });
        return { saved: true, id: worker.id, name: worker.name, next: "It is on the roster. Hand it work from the employees workspace; it starts in ask-first mode." };
      } catch (error) {
        if (error instanceof CoworkerValidationError) return { saved: false, error: error.message };
        log.error("Saving a chat as an agent failed:", error);
        return { saved: false, error: "Could not save the agent. Try again." };
      }
    },
  });
}
