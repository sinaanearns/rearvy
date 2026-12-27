import "server-only";

import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "../types";
import { createServerLogger } from "@/lib/server-logger";
import { resolvePersonalRoots, searchLocalFiles, titleForMatches } from "@/lib/local-files/search";

const log = createServerLogger("LocalFilesTool");

export function findLocalFiles(ctx: ToolContext) {
  return tool({
    description:
      "Find files on the user's own computer by name, in their Documents, Desktop and Downloads folders. Use for \"find that PDF\", \"where is my 2025 tax return\", \"list last year's tax returns\". Words in the query must appear in the file name or in a folder name above it, so a folder name such as \"2025 Tax Returns\" finds the files inside it. Returns names, sizes and dates only; it never reads file contents. The result is shown to the user as a list card on screen, so keep your spoken answer to one short sentence.",
    inputSchema: z.object({
      query: z
        .string()
        .trim()
        .max(120)
        .optional()
        .describe("Words from the file or folder name. Leave empty to list recent files of a type."),
      extensions: z
        .array(z.string().trim().regex(/^\.?[a-zA-Z0-9]{1,8}$/))
        .max(8)
        .optional()
        .describe("File types without the dot, e.g. [\"pdf\"] or [\"docx\", \"doc\"]."),
      folders: z
        .array(z.enum(["documents", "desktop", "downloads"]))
        .max(3)
        .optional()
        .describe("Limit the search to some personal folders. Default: all three."),
      modifiedWithinDays: z
        .number()
        .int()
        .min(1)
        .max(3650)
        .optional()
        .describe("Only files changed in the last N days."),
      limit: z.number().int().min(1).max(50).optional().default(10),
    }),
    execute: async ({ query, extensions, folders, modifiedWithinDays, limit }) => {
      // The server only sees the user's own files when it runs on their machine.
      if (!ctx.isDesktopApp || process.env.VERCEL) {
        return {
          ok: false as const,
          error: "Searching files on this computer only works in the Rearvy desktop app.",
        };
      }
      if (!query && (!extensions || extensions.length === 0) && !modifiedWithinDays) {
        return {
          ok: false as const,
          error: "Give a name to look for, a file type, or how recent the file is.",
        };
      }

      try {
        const roots = await resolvePersonalRoots(folders ?? ["documents", "desktop", "downloads"]);
        if (roots.length === 0) {
          return { ok: false as const, error: "None of the personal folders could be found on this computer." };
        }
        const result = await searchLocalFiles({
          roots,
          query,
          extensions,
          modifiedAfter: modifiedWithinDays ? new Date(Date.now() - modifiedWithinDays * 24 * 60 * 60 * 1000) : undefined,
          limit,
        });

        if (result.matches.length === 0) {
          return {
            ok: true as const,
            title: "No matching files",
            total: 0,
            files: [],
            truncated: result.truncated,
            message: result.truncated
              ? "No match yet; the search stopped early because there are a lot of files. Try a more specific name."
              : "No files matched in Documents, Desktop or Downloads.",
          };
        }

        return {
          ok: true as const,
          title: titleForMatches(result.matches, query),
          total: result.total,
          files: result.matches.map((match) => ({
            name: match.name,
            path: match.path,
            sizeBytes: match.sizeBytes,
            modifiedAt: match.modifiedAt,
          })),
          truncated: result.truncated,
          message: `Found ${result.total} file${result.total === 1 ? "" : "s"}${result.truncated ? " (the search stopped early, so there may be more)" : ""}.`,
        };
      } catch (error) {
        log.error("Local file search failed", error);
        return { ok: false as const, error: "The file search could not run." };
      }
    },
  });
}
