import "server-only";

import { tool } from "ai";
import { z } from "zod";

import { webApiJobInputSchemas } from "@/lib/api-anything/jobs";
import {
  callWebApi,
  listWebApiOperations,
  listWebApiSites,
  runWebApiDesktopTask,
} from "@/lib/api-anything/service";
import { WebApiError } from "@/lib/api-anything/spec";
import type { ToolContext } from "../types";

/**
 * Website APIs, learned with API Anything from each site's own frontend.
 * A call answers in about a second with compact JSON and no browser, so it
 * comes before runBrowserTask and firecrawlInteract for any site listed here.
 * Teaching, scouting and sign-in need the owner's desktop app. Only read
 * operations are ever run.
 */

const BUNDLED_SITES =
  "Google Flights (flight search, price calendar), Hacker News, X and Instagram profiles, YouTube, Airbnb and Amazon search, LinkedIn (profiles, companies, search; needs the owner's sign-in) and Goodreads";

function failure(error: unknown) {
  if (error instanceof WebApiError) return { ok: false as const, error: error.message };
  throw error;
}

export function webApiListSitesTool(ctx: ToolContext) {
  return tool({
    description: `List the websites Rearvy can call directly as an API (no browser): ${BUNDLED_SITES}, plus any site the owner's agents have taught. Each site lists its operation names and whether the owner is signed in. Prefer these over web search or a browser for these sites.`,
    inputSchema: z.object({}),
    execute: async () => {
      const sites = await listWebApiSites(ctx.adminDb, ctx.userId);
      return { sites };
    },
  });
}

export function webApiListOperationsTool(ctx: ToolContext) {
  return tool({
    description:
      "Show one web API site's operations: each one's inputs (with formats and examples), whether it needs a browser or the owner's sign-in, and the site's notes (caveats such as \"airport codes only\"). Read the notes before calling.",
    inputSchema: z.object({
      site: z.string().min(1).max(64).describe("The site's name from webApiListSites, e.g. google-flights."),
    }),
    execute: async ({ site }) => {
      try {
        return { ok: true as const, ...(await listWebApiOperations(ctx.adminDb, ctx.userId, site)) };
      } catch (error) {
        return failure(error);
      }
    },
  });
}

export function webApiCallTool(ctx: ToolContext) {
  return tool({
    description:
      "Call a website's operation as an API and get JSON back, usually in about a second. Check `ok` before using `data`; `truncated` means partial. `ok: true` with empty data means nothing was found. On failure, follow `next` at most once, then stop and report: every retry costs the site's patience and can look like abuse.",
    inputSchema: z.object({
      site: z.string().min(1).max(64).describe("The site's name, e.g. goodreads."),
      op: z.string().min(1).max(64).describe("The operation's name, e.g. searchBooks."),
      args: z
        .record(z.string(), z.unknown())
        .optional()
        .describe("The operation's inputs by name, e.g. {\"q\": \"piranesi\"}."),
    }),
    execute: async ({ site, op, args }) => {
      try {
        return await callWebApi(ctx.adminDb, ctx.userId, { site, op, args });
      } catch (error) {
        return failure(error);
      }
    },
  });
}

export function webApiScoutTool(ctx: ToolContext) {
  return tool({
    description:
      "First step in teaching a site (desktop app only). Loads a page in the owner's desktop browser and summarizes the requests it made: for the top candidates, where the example values appear, a suggested extract path and fields with sample values, JSON embedded in the page (a ready `embedded` regex) and repeated HTML lists (a ready `html` recipe). Pass an example value that appears in the URL, e.g. url \"https://site.com/search?q=kittens\" with examples {\"q\": \"kittens\"}. Before teaching, agree with the owner which operations to build: name(inputs) -> fields. Returns a capture id that webApiTeach can learn from without loading the page again.",
    inputSchema: webApiJobInputSchemas.scout,
    execute: async (input) => {
      try {
        return await runWebApiDesktopTask(ctx.adminDb, ctx.userId, "scout", input);
      } catch (error) {
        return failure(error);
      }
    },
  });
}

export function webApiTeachTool(ctx: ToolContext) {
  return tool({
    description:
      "Teach Rearvy a new website operation (desktop app only; read operations only). The desktop loads `trigger` (a URL with {param} placeholders) once with `example` and once with `example2`; the part of the site's request that changed with the inputs becomes the operation's parameters. Example values must be at least 3 characters, distinct, and appear in the request. Shape the answer with `extract` + `pick` for JSON, `html` ({items, fields}; \"a@href\" reads an attribute; \"all:<css>\" returns every match) for server-rendered lists, or `embedded` (a regex whose group 1 starts JSON in the page) from webApiScout's outline. An operation with no inputs needs `match` ({path}). To fix a wrong recipe without loading pages again, pass `fromCapture` (and `pickRequest`) from the previous result. Check `preview` in the result, then call the new operation with an input that was not an example to verify it.",
    inputSchema: webApiJobInputSchemas.teach,
    execute: async (input) => {
      try {
        return await runWebApiDesktopTask(ctx.adminDb, ctx.userId, "teach", input);
      } catch (error) {
        return failure(error);
      }
    },
  });
}

export function webApiVerifyTool(ctx: ToolContext) {
  return tool({
    description:
      "Health-check every read operation of one web API site with its stored examples, repairing what drifted (desktop app only). Use after a site redesign or when calls start failing with drift.",
    inputSchema: webApiJobInputSchemas.verify,
    execute: async (input) => {
      try {
        return await runWebApiDesktopTask(ctx.adminDb, ctx.userId, "verify", input);
      } catch (error) {
        return failure(error);
      }
    },
  });
}

export function webApiLoginTool(ctx: ToolContext) {
  return tool({
    description:
      "Open a sign-in window for a site on the owner's desktop so web API calls can use their account (needed when a call answers class \"auth\", and for LinkedIn). The owner signs in themselves, clears any 2FA or CAPTCHA, and closes the window; you never see or type a password. Waits up to about four minutes. Then retry the call once.",
    inputSchema: webApiJobInputSchemas.login,
    execute: async (input) => {
      try {
        return await runWebApiDesktopTask(ctx.adminDb, ctx.userId, "login", input);
      } catch (error) {
        return failure(error);
      }
    },
  });
}
