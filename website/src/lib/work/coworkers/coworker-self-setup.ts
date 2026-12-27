import "server-only";

import { tool } from "ai";
import type { Firestore } from "firebase-admin/firestore";
import { z } from "zod";

import {
  COWORKER_NAME_MAX,
  COWORKER_ROLE_MAX,
  COWORKER_TITLE_MAX,
  CoworkerValidationError,
  type Coworker,
} from "./coworker-model";
import { getCoworker, updateCoworker } from "./coworker-store";

/**
 * A worker added with "+" starts blank: no title, no standing role. Instead of
 * a form, it is set up by talking to it. Only a blank, non-default worker is
 * offered this, so it can never rewrite one the owner already set up.
 */
export function coworkerNeedsSetup(coworker: Pick<Coworker, "is_default" | "title" | "role">): boolean {
  return !coworker.is_default && !coworker.title.trim() && !coworker.role.trim();
}

export const SELF_SETUP_PROMPT = `You were just added and have no job yet. Do not show a form or ask the owner to fill anything in. Work out what you are for from what they say: if they gave you a job or described one, call setUpSelf in this same turn with a short name, a job title and standing instructions (the goal, how you should work, rules they gave), then carry on with their request. If they only said hello, ask one short question about what they want you to do. You can only set your name, title and standing instructions; permissions and access stay with the owner.`;

/** Lets one blank worker fill in its own name, title and standing role from the conversation. */
export function setUpSelfTool(db: Firestore, userId: string, coworkerId: string) {
  return tool({
    description:
      "Set up yourself from what the owner just told you: a short name, a job title and standing instructions for every future run. Only works while you have no title or role yet. Never include secrets or personal data.",
    inputSchema: z
      .object({
        name: z.string().trim().min(1).max(COWORKER_NAME_MAX).describe("A short first name or role name, e.g. 'Quinn' or 'Lead finder'."),
        title: z.string().trim().min(1).max(COWORKER_TITLE_MAX).describe("Job title, e.g. 'Finds and qualifies leads'."),
        role: z.string().trim().min(20).max(COWORKER_ROLE_MAX).describe("Standing instructions: the goal, how to work, rules the owner gave."),
      })
      .strict(),
    execute: async ({ name, title, role }) => {
      try {
        const current = await getCoworker(db, userId, coworkerId);
        if (!current || !coworkerNeedsSetup(current)) {
          return { ok: false, error: "You are already set up. Ask the owner to change your role." };
        }
        const updated = await updateCoworker(db, userId, coworkerId, {
          expectedVersion: current.version,
          patch: { name, title, role },
        });
        return { ok: true, name: updated.name, title: updated.title };
      } catch (error) {
        if (error instanceof CoworkerValidationError) return { ok: false, error: error.message };
        return { ok: false, error: "Could not save your setup. Try again." };
      }
    },
  });
}
