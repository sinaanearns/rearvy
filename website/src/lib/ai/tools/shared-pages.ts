import { tool } from "ai";

import { sharedPageContentSchema, SharedPageError } from "@/lib/shared-pages/shared-page-model";
import { createSharedPage } from "@/lib/shared-pages/shared-page-store";
import { getConfiguredAppOrigin } from "@/lib/utils/url";
import type { ToolContext } from "../types";

/**
 * Builds a page for the owner: options compared side by side, a plan, a short
 * report. It is private to them the moment it is made. A worker cannot publish
 * anything with this; turning a share link on is a button the owner presses.
 */
export function buildSharedPage(ctx: ToolContext) {
  return tool({
    description:
      "Build a page for the owner that lays something out properly, for example options compared side by side (use a 'comparison' block with pros, cons and facts), a table, a checklist or a short plan. Use it when a long answer would be easier to read as a page. Only put in facts you actually found or were told; never invent prices, ratings, phone numbers or links. The page is private to the owner; give them the returned link and tell them they can switch on sharing from the page. Text is shown as plain text, so do not use HTML or markdown.",
    inputSchema: sharedPageContentSchema,
    execute: async (page) => {
      try {
        const created = await createSharedPage(ctx.adminDb, ctx.userId, page);
        return {
          ok: true,
          url: `${getConfiguredAppOrigin()}/s/${created.token}`,
          note: "The page is private to the owner. They can switch on a share link from the page itself.",
        };
      } catch (error) {
        if (error instanceof SharedPageError) return { ok: false, error: error.message };
        return { ok: false, error: "The page could not be saved." };
      }
    },
  });
}
