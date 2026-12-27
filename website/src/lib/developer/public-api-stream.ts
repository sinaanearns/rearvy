type OpenAIStreamMetadata = {
  id: string;
  model: string;
  created: number;
};

function eventLine(value: unknown) {
  return `data: ${JSON.stringify(value)}\n\n`;
}

function completionChunk(
  metadata: OpenAIStreamMetadata,
  delta: Record<string, unknown>,
  finishReason: string | null
) {
  return {
    id: metadata.id,
    object: "chat.completion.chunk",
    created: metadata.created,
    model: metadata.model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
}

/** Converts the AI SDK's UTF-8 text stream to the familiar OpenAI SSE wire format. */
export function createOpenAITextEventStream(
  source: ReadableStream<Uint8Array>,
  metadata: OpenAIStreamMetadata
) {
  const reader = source.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let cancelled = false;

  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        encoder.encode(eventLine(completionChunk(metadata, { role: "assistant" }, null)))
      );

      const pump = async (): Promise<void> => {
        try {
          const { done, value } = await reader.read();
          if (cancelled) return;
          if (done) {
            const remainder = decoder.decode();
            if (remainder) {
              controller.enqueue(
                encoder.encode(
                  eventLine(completionChunk(metadata, { content: remainder }, null))
                )
              );
            }
            controller.enqueue(
              encoder.encode(eventLine(completionChunk(metadata, {}, "stop")))
            );
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            controller.close();
            return;
          }

          const text = decoder.decode(value, { stream: true });
          if (text) {
            controller.enqueue(
              encoder.encode(eventLine(completionChunk(metadata, { content: text }, null)))
            );
          }
          await pump();
        } catch (error) {
          if (!cancelled) controller.error(error);
        }
      };

      void pump();
    },
    async cancel(reason) {
      cancelled = true;
      await reader.cancel(reason);
    },
  });
}
