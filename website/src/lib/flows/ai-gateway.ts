import type { z } from "zod";

import { FlowError } from "./types";
import type { AiGateway } from "./services-types";

/**
 * Model access for AI nodes. Automations always use the free routing tier and
 * never request premium models, so a busy schedule cannot turn into an
 * unbounded bill; a per-run call cap (see limits) bounds volume.
 */
export function createAiGateway(userId: string): AiGateway {
  return {
    async generateText({ system, prompt, maxOutputTokens, temperature, signal }) {
      const { aiCompletionService } = await import("@/lib/ai/model-router");
      const result = await aiCompletionService.generateText({
        task: "summary",
        routingMode: "fast",
        allowPremium: false,
        maxCostTier: "free",
        userId,
        system,
        prompt,
        temperature,
        maxOutputTokens,
        timeoutMs: 45_000,
        abortSignal: signal,
      });
      if (result.aiUnavailable) {
        throw new FlowError("ai", "No AI model is available right now. Try again shortly.", { retryable: true });
      }
      return { text: result.text, model: result.modelRoute?.providerModel ?? null };
    },

    async generateObject<T extends z.ZodTypeAny>(request: {
      system?: string;
      prompt: string;
      schema: T;
      maxOutputTokens?: number;
      temperature?: number;
      signal: AbortSignal;
    }) {
      const { aiCompletionService } = await import("@/lib/ai/model-router");
      const result = await aiCompletionService.generateObject({
        task: "json_classification",
        routingMode: "fast",
        allowPremium: false,
        maxCostTier: "free",
        userId,
        system: request.system,
        prompt: request.prompt,
        schema: request.schema,
        temperature: request.temperature,
        maxOutputTokens: request.maxOutputTokens,
        timeoutMs: 45_000,
      });
      return { object: result.object as z.infer<T>, model: result.modelRoute?.providerModel ?? null };
    },
  };
}
