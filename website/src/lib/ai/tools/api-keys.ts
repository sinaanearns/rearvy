import { tool } from "ai";
import { z } from "zod";

import {
  ApiKeyVaultError,
  listApiKeyHandles,
  requestWithApiKey,
} from "@/lib/work/api-keys/api-key-vault";
import type { ToolContext } from "../types";

/**
 * The owner's own API keys for any service, used without the model ever seeing
 * them: the model names a key and an endpoint, the server attaches the key and
 * sends the request only to that key's domain. Reading is free; in chat,
 * anything that can change data (POST, PUT, PATCH, DELETE) waits for the
 * owner's approval card. Autonomous workers run it directly.
 */

export function listApiKeysTool(ctx: ToolContext) {
  return tool({
    description:
      "List the API keys the owner saved for Rearvy to use (OpenAI, Stripe, any service): each key's name, the API domain it works with, and how it is sent. Never returns the key itself. Use before callApiWithKey.",
    inputSchema: z.object({}),
    execute: async () => {
      const keys = await listApiKeyHandles(ctx.adminDb, ctx.userId);
      return {
        keys: keys.map((key) => ({
          name: key.name,
          domain: key.domain,
          sentAs:
            key.placement.kind === "bearer"
              ? "Authorization: Bearer"
              : key.placement.kind === "header"
                ? `header ${key.placement.name}`
                : `query parameter ${key.placement.name}`,
          lastUsed: key.last_used_at,
        })),
        note:
          keys.length === 0
            ? "No API keys are saved. The owner can add one in Settings → Accounts → API keys."
            : undefined,
      };
    },
  });
}

export function callApiWithKeyTool(ctx: ToolContext) {
  return tool({
    description:
      "Call a third-party API with one of the owner's saved API keys. Give the key's name and a full HTTPS URL on that key's domain; the key is attached on the server and is never visible to you. Send JSON bodies with `json`. Redirects are not followed. In chat, requests that can change data need the owner's approval.",
    needsApproval: async ({ method }) => !ctx.missionId && method !== "GET",
    inputSchema: z.object({
      key: z.string().min(1).max(60).describe("The saved key's name, from listApiKeys."),
      method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
      url: z.string().url().max(2_000).describe("Full HTTPS URL on the key's domain."),
      query: z.record(z.string(), z.string()).optional(),
      json: z.unknown().optional().describe("JSON request body for POST, PUT or PATCH."),
      headers: z
        .record(z.string(), z.string())
        .optional()
        .describe("Extra headers. Authorization and the key's own header are always set by the server."),
    }),
    execute: async ({ key, method, url, query, json, headers }) => {
      try {
        return await requestWithApiKey(ctx.adminDb, ctx.userId, {
          keyName: key,
          method,
          url,
          query,
          json,
          headers,
        });
      } catch (error) {
        if (error instanceof ApiKeyVaultError) throw new Error(error.message);
        throw error;
      }
    },
  });
}
