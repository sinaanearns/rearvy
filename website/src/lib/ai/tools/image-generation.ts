import { tool } from "ai";
import { z } from "zod";

import type { ToolContext } from "../types";

/**
 * Free image generation through Pollinations, which needs no account or key.
 * The tool builds the image address and returns it; the image is produced when
 * the address is opened. Only the prompt leaves Rearvy. Quality and uptime
 * belong to the free service and are not guaranteed.
 */
const BASE = "https://image.pollinations.ai/prompt/";
const MAX_PROMPT = 800;

export function buildImageUrl(input: { prompt: string; width?: number; height?: number; seed?: number }) {
  const prompt = input.prompt.replace(/\s+/g, " ").trim().slice(0, MAX_PROMPT);
  const width = Math.min(Math.max(Math.round(input.width ?? 1024), 256), 1536);
  const height = Math.min(Math.max(Math.round(input.height ?? 1024), 256), 1536);
  const params = new URLSearchParams({
    width: String(width),
    height: String(height),
    nologo: "true",
    model: "flux",
  });
  if (input.seed !== undefined) {
    params.set("seed", String(Math.abs(Math.trunc(input.seed)) % 2_147_483_647));
  }
  return { prompt, width, height, url: `${BASE}${encodeURIComponent(prompt)}?${params.toString()}` };
}

export function generateImage(ctx: ToolContext) {
  void ctx;
  return tool({
    description:
      "Generate an image from a text description (free, no key). Returns an image link and markdown to show it. Describe subject, style, lighting and composition. Do not put personal data in the prompt: it is sent to a free third-party service.",
    inputSchema: z.object({
      prompt: z.string().trim().min(3).max(MAX_PROMPT),
      width: z.number().int().min(256).max(1536).optional(),
      height: z.number().int().min(256).max(1536).optional(),
      seed: z.number().int().optional(),
    }),
    execute: async (input) => {
      const image = buildImageUrl(input);
      return {
        type: "generated-image",
        prompt: image.prompt,
        width: image.width,
        height: image.height,
        url: image.url,
        markdown: `![${image.prompt.slice(0, 80)}](${image.url})`,
        note: "Produced by the free Pollinations service when the link is opened.",
      };
    },
  });
}
