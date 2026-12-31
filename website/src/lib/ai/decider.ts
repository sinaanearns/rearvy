import { z } from "zod";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("Decider");
const tasks = ["chat_assistant", "summary", "email_draft", "analytics_explanation",
  "research_synthesis", "content_creation", "deep_business_reasoning", "workflow_reasoning", "coding"] as const;
const criteria: Record<typeof tasks[number], string> = {
  chat_assistant: "General conversation, questions, or unclear requests",
  summary: "Summarize supplied material",
  email_draft: "Write an email or reply",
  analytics_explanation: "Interpret metrics or reports",
  research_synthesis: "Research or verify facts across sources",
  content_creation: "Write articles, scripts, or marketing copy",
  deep_business_reasoning: "Evaluate strategy, forecasts, or complex tradeoffs",
  workflow_reasoning: "Plan multi-step tasks or tool use",
  coding: "Write, debug, or review software",
};

const responseSchema = z.object({
  answers: z.object({
    route: z.object({
      type: z.literal("choice"),
      choice: z.enum(tasks),
      confidence: z.number().min(0).max(1),
    }),
  }),
  usage: z.object({
    input_tokens: z.number().int().nonnegative(),
    output_tokens: z.number().int().nonnegative(),
  }),
});

// One circuit per server process. Never cache user text or decisions.
export function createDecider() {
  let retryAt = 0;
  return async (text: string, model: string, key: string) => {
    if (!key || !model || !text.trim() || Date.now() < retryAt) return null;
    try {
      const response = await fetch("https://integrate.api.nvidia.com/v1/decisions", {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(1800),
        headers: { Authorization: 'Bearer ' + key, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          state: text.slice(0, 2000),
          questions: {
            route: { type: "choice", instructions: "Which task best describes the request?", criteria },
          },
        }),
      });
      if (!response.ok) throw new Error(String(response.status));
      const { answers, usage } = responseSchema.parse(await response.json());
      return {
        task: answers.route.confidence >= 0.8 ? answers.route.choice : null,
        usage: { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens },
      };
    } catch (error) {
      retryAt = Date.now() + 60_000;
      log.warn("Decision routing unavailable. Using local classification for one minute.", {
        status: error instanceof Error && /^\d{3}$/.test(error.message) ? error.message : "transport_or_schema",
      });
      return null;
    }
  };
}

export const decideTask = createDecider();
