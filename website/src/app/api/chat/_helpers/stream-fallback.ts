export type ModelFallbackStreamChunk = {
  type: string;
  delta?: unknown;
  errorText?: unknown;
  [key: string]: unknown;
};

export type ModelStreamAttempt<TChunk extends ModelFallbackStreamChunk> = {
  id: string;
  stream: ReadableStream<TChunk>;
  getError?: () => unknown;
};

export type ModelStreamFailure<TChunk extends ModelFallbackStreamChunk> = {
  attempt: ModelStreamAttempt<TChunk>;
  attemptIndex: number;
  error: unknown;
  errorText: string;
};

type CreateModelFallbackStreamOptions<
  TChunk extends ModelFallbackStreamChunk,
> = {
  maxAttempts: number;
  /** Distinguishes the user's Stop/disconnect from a provider-side timeout. */
  abortSignal?: AbortSignal;
  createAttempt: (
    attemptIndex: number,
    failures: readonly ModelStreamFailure<TChunk>[]
  ) => Promise<ModelStreamAttempt<TChunk> | null>;
  shouldRetry: (
    error: unknown,
    failure: ModelStreamFailure<TChunk>
  ) => boolean;
  onAttemptFailure?: (
    failure: ModelStreamFailure<TChunk>
  ) => void | Promise<void>;
  createErrorChunk?: (errorText: string) => TChunk;
};

const NON_CONTENT_CHUNK_TYPES = new Set([
  "start",
  "message-metadata",
  "start-step",
  "finish-step",
  "text-start",
  "text-end",
  "reasoning-start",
  "reasoning-end",
  "finish",
  "error",
]);

function isMeaningfulChunk(chunk: ModelFallbackStreamChunk) {
  if (chunk.type === "text-delta" || chunk.type === "reasoning-delta") {
    return typeof chunk.delta === "string" && chunk.delta.length > 0;
  }

  // An abort represents an intentional stop. Once received, it must be passed
  // through instead of silently starting another model request.
  if (chunk.type === "abort") {
    return true;
  }

  return !NON_CONTENT_CHUNK_TYPES.has(chunk.type);
}

function getErrorText(error: unknown, fallback: string) {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }

  if (typeof error === "string" && error.trim()) {
    return error.trim();
  }

  return fallback;
}

export function createModelFallbackStream<
  TChunk extends ModelFallbackStreamChunk,
>(options: CreateModelFallbackStreamOptions<TChunk>) {
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts));
  let activeReader: ReadableStreamDefaultReader<TChunk> | null = null;

  return new ReadableStream<TChunk>({
    async start(controller) {
      const failures: ModelStreamFailure<TChunk>[] = [];

      try {
        for (let attemptIndex = 0; attemptIndex < maxAttempts; attemptIndex += 1) {
          if (options.abortSignal?.aborted) {
            controller.enqueue({ type: "abort" } as TChunk);
            return;
          }
          const attempt = await options.createAttempt(attemptIndex, failures);
          if (!attempt) {
            break;
          }

          const bufferedChunks: TChunk[] = [];
          let committed = false;
          let attemptFailure: ModelStreamFailure<TChunk> | null = null;
          activeReader = attempt.stream.getReader();

          try {
            while (true) {
              const { done, value } = await activeReader.read();
              if (done) {
                break;
              }

              const unexpectedAbort = value.type === "abort" &&
                options.abortSignal && !options.abortSignal.aborted;
              if (value.type === "error" || unexpectedAbort) {
                const rawError =
                  attempt.getError?.() ??
                  (unexpectedAbort
                    ? new Error(typeof value.reason === "string"
                        ? value.reason : "AI model stream aborted unexpectedly.")
                    : null) ??
                  (typeof value.errorText === "string"
                    ? new Error(value.errorText)
                    : new Error("AI model stream failed."));
                const errorText = getErrorText(
                  rawError,
                  typeof value.errorText === "string"
                    ? value.errorText
                    : "AI model stream failed."
                );

                if (committed) {
                  controller.enqueue(unexpectedAbort
                    ? (options.createErrorChunk?.(errorText) ??
                        { type: "error", errorText } as TChunk)
                    : value);
                  return;
                }

                attemptFailure = {
                  attempt,
                  attemptIndex,
                  error: rawError,
                  errorText,
                };
                break;
              }

              if (!committed && isMeaningfulChunk(value)) {
                for (const bufferedChunk of bufferedChunks) {
                  controller.enqueue(bufferedChunk);
                }
                bufferedChunks.length = 0;
                committed = true;
              }

              if (committed) {
                controller.enqueue(value);
              } else {
                bufferedChunks.push(value);
              }
            }
          } catch (error) {
            if (committed) {
              throw error;
            }

            attemptFailure = {
              attempt,
              attemptIndex,
              error,
              errorText: getErrorText(error, "AI model stream failed."),
            };
          } finally {
            if (attemptFailure) {
              await activeReader.cancel(attemptFailure.error).catch(() => undefined);
            }
            activeReader = null;
          }

          if (committed) {
            return;
          }

          const failure =
            attemptFailure ??
            ({
              attempt,
              attemptIndex,
              error: new Error("AI model returned an empty response."),
              errorText: "AI model returned an empty response.",
            } satisfies ModelStreamFailure<TChunk>);
          failures.push(failure);
          await options.onAttemptFailure?.(failure);

          const canTryAgain =
            attemptIndex + 1 < maxAttempts &&
            options.shouldRetry(failure.error, failure);
          if (canTryAgain) {
            continue;
          }

          for (const bufferedChunk of bufferedChunks) {
            controller.enqueue(bufferedChunk);
          }
          controller.enqueue(
            options.createErrorChunk?.(failure.errorText) ??
              ({ type: "error", errorText: failure.errorText } as TChunk)
          );
          return;
        }

        const errorText =
          failures.at(-1)?.errorText ?? "No healthy AI model is available right now.";
        controller.enqueue(
          options.createErrorChunk?.(errorText) ??
            ({ type: "error", errorText } as TChunk)
        );
      } finally {
        controller.close();
      }
    },
    async cancel(reason) {
      await activeReader?.cancel(reason).catch(() => undefined);
    },
  });
}
