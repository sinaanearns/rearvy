import { tool } from "ai";
import { z } from "zod";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { listAccountDocs } from "@/lib/integrations/accounts";
import type { ToolContext } from "../types";

/**
 * Lets the assistant work with people who connected more than one account of
 * a platform: see which accounts exist, and switch to the one the person
 * means. Each platform's default account is used until switched.
 */

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

export function listConnectedAccounts(ctx: ToolContext) {
  return tool({
    description:
      "List the person's connected accounts per platform (Gmail, Google Calendar, Drive, YouTube, GitHub, Slack, Notion, Shopify…), marking each platform's default. Use it when the person mentions a specific account, or before acting on a platform that has more than one account and the request does not say which.",
    inputSchema: z.object({
      platform: z
        .string()
        .max(40)
        .optional()
        .describe("Only this platform, e.g. gmail, google_calendar, youtube, github, slack."),
    }),
    execute: async ({ platform }) => {
      let query = ctx.adminDb.collection(COLLECTIONS.INTEGRATIONS).where("user_id", "==", ctx.userId);
      if (platform) query = query.where("provider", "==", platform);
      const snapshot = await query.limit(200).get();
      const providers = [...new Set(snapshot.docs.map((doc) => text(doc.get("provider"))).filter(Boolean))];
      const platforms = await Promise.all(
        providers.map(async (provider) => {
          const docs = await listAccountDocs(ctx.adminDb, ctx.userId, provider);
          const chosen = ctx.accountPreferences?.get(provider) ?? null;
          return {
            platform: provider,
            accounts: docs.map((doc, index) => ({
              name: text(doc.get("provider_account_name")) || doc.id,
              status: text(doc.get("status")) || "unknown",
              default: index === 0,
            })),
            using_this_reply: chosen,
          };
        })
      );
      return {
        platforms,
        note: "Each platform's default account is used unless you call useConnectedAccount. When a platform has several accounts and the request does not say which, ask the person.",
      };
    },
  });
}

export function chooseConnectedAccount(ctx: ToolContext) {
  return tool({
    description:
      "Use a specific connected account of a platform for the rest of this reply, e.g. the person said \"check my work Gmail\". Give the platform and the account's name or email as listed by listConnectedAccounts.",
    inputSchema: z.object({
      platform: z.string().min(2).max(40).describe("e.g. gmail, google_calendar, google_drive, slack"),
      account: z.string().min(1).max(200).describe("The account's name or email."),
    }),
    execute: async ({ platform, account }) => {
      const docs = await listAccountDocs(ctx.adminDb, ctx.userId, platform);
      const wanted = account.trim().toLowerCase();
      const match =
        docs.find((doc) => text(doc.get("provider_account_name")).toLowerCase() === wanted) ??
        docs.find((doc) => text(doc.get("provider_account_name")).toLowerCase().includes(wanted));
      if (!match) {
        return {
          ok: false,
          message: `No ${platform} account matches "${account}".`,
          accounts: docs.map((doc) => text(doc.get("provider_account_name")) || doc.id),
        };
      }
      const name = text(match.get("provider_account_name")) || match.id;
      ctx.accountPreferences ??= new Map();
      ctx.accountPreferences.set(platform, name);
      return { ok: true, message: `Using ${name} for ${platform} for the rest of this reply.` };
    },
  });
}
