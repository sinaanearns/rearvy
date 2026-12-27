import { tool } from "ai";
import { z } from "zod";

import type { ToolContext } from "../types";
import {
  createDriveTextFile,
  listDriveFiles,
  readDriveFileText,
} from "@/lib/integrations/google-drive/client";
import { preferredAccount } from "@/lib/integrations/accounts";

function notConnected(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    ok: false as const,
    error: message,
    errorCode: /not connected/i.test(message)
      ? ("integration_not_connected" as const)
      : ("google_drive_request_failed" as const),
  };
}

export function searchGoogleDriveTool(ctx: ToolContext) {
  return tool({
    description:
      "Search the user's connected Google Drive for files by name or content. Returns file metadata only, never file contents. Requires Google Drive to be connected.",
    inputSchema: z.object({
      query: z
        .string()
        .optional()
        .describe("Text to match against file names and contents."),
      folderId: z
        .string()
        .optional()
        .describe("Restrict the search to one folder id."),
      mimeType: z
        .string()
        .optional()
        .describe(
          "Restrict to one mime type, e.g. application/vnd.google-apps.document."
        ),
      modifiedAfter: z
        .string()
        .optional()
        .describe("ISO timestamp; only files modified after it are returned."),
      limit: z.number().int().min(1).max(100).default(20),
    }),
    execute: async ({ query, folderId, mimeType, modifiedAfter, limit }) => {
      try {
        const files = await listDriveFiles({
          accountHint: preferredAccount(ctx, "google_drive") ?? preferredAccount(ctx, "gmail"),
          userId: ctx.userId,
          query,
          folderId,
          mimeType,
          modifiedAfter,
          limit,
        });
        return {
          ok: true as const,
          files: files.map((file) => ({
            id: file.id,
            name: file.name,
            mimeType: file.mimeType,
            size: file.size,
            modifiedTime: file.modifiedTime,
            webViewLink: file.webViewLink,
            folder: file.folder,
            shared: file.shared,
          })),
          message: `Found ${files.length} Drive file${files.length === 1 ? "" : "s"}.`,
        };
      } catch (error) {
        return notConnected(error);
      }
    },
  });
}

export function readGoogleDriveFileTool(ctx: ToolContext) {
  return tool({
    description:
      "Read the text of one Google Drive file. Google Docs, Sheets, and Slides are exported as text; binary formats are not readable and return an explanation instead.",
    inputSchema: z.object({
      fileId: z.string().describe("The Drive file id to read."),
      maxBytes: z
        .number()
        .int()
        .min(1024)
        .max(2_097_152)
        .default(262_144)
        .describe("Maximum number of bytes to read."),
    }),
    execute: async ({ fileId, maxBytes }) => {
      try {
        const result = await readDriveFileText({
          accountHint: preferredAccount(ctx, "google_drive") ?? preferredAccount(ctx, "gmail"),
          userId: ctx.userId,
          fileId,
          maxBytes,
        });
        return {
          ok: true as const,
          file: {
            id: result.file.id,
            name: result.file.name,
            mimeType: result.file.mimeType,
            webViewLink: result.file.webViewLink,
          },
          text: result.text,
          message:
            result.text === null
              ? (result.reason ?? "The file could not be read as text.")
              : `Read ${result.text.length} characters from ${result.file.name}.`,
        };
      } catch (error) {
        return notConnected(error);
      }
    },
  });
}

export function createGoogleDriveFileTool(ctx: ToolContext) {
  return tool({
    description:
      "Create a new text file in the user's Google Drive. This writes to the user's Drive, so only use it when the user has asked for a file to be created.",
    inputSchema: z.object({
      name: z.string().min(1).max(255).describe("File name, including extension."),
      content: z.string().max(500_000).describe("The file's text content."),
      mimeType: z
        .string()
        .optional()
        .describe("Mime type for the new file. Defaults to text/plain."),
      folderId: z
        .string()
        .optional()
        .describe("Optional parent folder id. Defaults to the Drive root."),
    }),
    execute: async ({ name, content, mimeType, folderId }) => {
      try {
        const file = await createDriveTextFile({
          accountHint: preferredAccount(ctx, "google_drive") ?? preferredAccount(ctx, "gmail"),
          userId: ctx.userId,
          name,
          content,
          mimeType,
          folderId,
        });
        if (!file) {
          return {
            ok: false as const,
            error: "Google Drive did not return the created file.",
            errorCode: "google_drive_request_failed" as const,
          };
        }
        return {
          ok: true as const,
          file: {
            id: file.id,
            name: file.name,
            mimeType: file.mimeType,
            webViewLink: file.webViewLink,
          },
          message: `Created ${file.name} in Google Drive.`,
        };
      } catch (error) {
        return notConnected(error);
      }
    },
  });
}
