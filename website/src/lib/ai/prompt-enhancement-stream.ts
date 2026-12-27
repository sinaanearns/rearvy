import "server-only";

import { parsePartialJson } from "ai";
import {
  MAX_PROMPT_ENHANCEMENT_OUTPUT_CHARS,
  PROMPT_ENHANCEMENT_STREAM_TIMEOUT_MS,
  parseEnhancedPrompt,
  type PromptEnhancementEvent,
} from "./prompt-enhancement";
import type { AIStreamTextResult } from "./model-router";

type EnhancementStreamOptions = {
  signal: AbortSignal;
  generate: (signal: AbortSignal) => Promise<AIStreamTextResult["fullStream"]>;
  timeoutMs?: number;
  onError?: (error: unknown) => void;
};

/** Only validated prompt text reaches the composer; model reasoning stays private. */
export function createPromptEnhancementStreamResponse(options: EnhancementStreamOptions) {
  const generation = new AbortController();
  const encoder = new TextEncoder();
  let closed = false;
  let controller: ReadableStreamDefaultController<Uint8Array>;
  let timeout: ReturnType<typeof setTimeout>;

  const cleanup = () => {
    clearTimeout(timeout);
    options.signal.removeEventListener("abort", disconnect);
  };
  const close = () => {
    if (closed) return;
    closed = true;
    cleanup();
    controller.close();
  };
  const emit = (event: PromptEnhancementEvent) => {
    if (!closed) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
  };
  const disconnect = () => {
    generation.abort();
    close();
  };

  const body = new ReadableStream<Uint8Array>({
    start(streamController) {
      controller = streamController;
      options.signal.addEventListener("abort", disconnect, { once: true });
      timeout = setTimeout(() => {
        emit({ type: "error", message: "Prompt improvement took too long. Please try again." });
        generation.abort();
        close();
      }, options.timeoutMs ?? PROMPT_ENHANCEMENT_STREAM_TIMEOUT_MS);

      void (async () => {
        try {
          if (options.signal.aborted) {
            disconnect();
            return;
          }
          const parts = await options.generate(generation.signal);
          let raw = "";
          let preview = "";
          for await (const part of parts) {
            if (closed) break;
            if (part.type === "error" || part.type === "abort") {
              throw new Error("Prompt generation did not finish.");
            }
            if (part.finishReason === "length") {
              throw new Error("Prompt generation exceeded its output limit.");
            }
            if (part.type !== "text-delta") continue;
            raw += part.text ?? part.delta ?? "";
            if (raw.length > MAX_PROMPT_ENHANCEMENT_OUTPUT_CHARS * 6) {
              throw new Error("Prompt generation exceeded its text limit.");
            }

            // Do not extract JSON from inside reasoning or other model prose.
            // Such responses can still be validated when generation finishes.
            if (!raw.trimStart().startsWith("{")) continue;
            const { value } = await parsePartialJson(raw);
            const candidate = value && typeof value === "object" && !Array.isArray(value)
              ? value.prompt
              : null;
            if (typeof candidate !== "string" || candidate.length > MAX_PROMPT_ENHANCEMENT_OUTPUT_CHARS) continue;
            if (candidate.length > preview.length && candidate.startsWith(preview)) {
              emit({ type: "delta", text: candidate.slice(preview.length) });
              preview = candidate;
            }
          }
          if (closed) return;
          const text = parseEnhancedPrompt(raw);
          if (!text) throw new Error("Prompt generation returned no valid prompt.");
          emit({ type: "complete", text });
        } catch (error) {
          if (!closed) {
            options.onError?.(error);
            emit({ type: "error", message: "Could not improve your prompt. Please try again." });
          }
        } finally {
          generation.abort();
          close();
        }
      })();
    },
    cancel() {
      closed = true;
      generation.abort();
      cleanup();
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Content-Type-Options": "nosniff",
      "X-Accel-Buffering": "no",
    },
  });
}
