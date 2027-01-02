import type { ToolSet } from "ai";

/** Detached text can complete. A tool call always needs its live client. */
export function attachedTools(
  tools: ToolSet,
  verifyClient: () => void,
): ToolSet {
  return Object.fromEntries(
    Object.entries(tools).map(([name, tool]) => {
      const execute = tool.execute;
      if (!execute) return [name, tool];
      return [
        name,
        {
          ...tool,
          execute: new Proxy(execute, {
            apply(target, receiver, args) {
              verifyClient();
              return Reflect.apply(target, receiver, args);
            },
          }),
        },
      ];
    }),
  );
}

/**
 * Keep draining a server-owned SSE stream after its browser detaches. Only the
 * current subscriber receives bytes. No transcript buffer or replay of tools.
 */
export function backgroundStream(
  source: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  onDetach?: () => void,
) {
  let attached = true;
  let output!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      output = controller;
    },
    cancel() {
      attached = false;
      onDetach?.();
    },
  });
  const reader = source.getReader();
  const encode = new TextEncoder();
  const send = (value: Uint8Array) => {
    if (attached) output.enqueue(value);
  };
  const abort = () => {
    void reader.cancel(signal.reason).catch(() => {});
  };
  const done = (async () => {
    signal.addEventListener("abort", abort, { once: true });
    // Insert heartbeats only on event boundaries, never inside split UTF-8 or JSON.
    let atBoundary = true;
    const beat = () => {
      if (atBoundary) send(encode.encode(": working\n\n"));
    };
    const timer = setInterval(beat, 15000);
    try {
      beat();
      if (signal.aborted) abort();
      while (!signal.aborted) {
        const chunk = await reader.read();
        if (chunk.done) break;
        const value = chunk.value;
        atBoundary = value.at(-1) === 10 && value.at(-2) === 10;
        send(value);
      }
      if (signal.aborted) throw signal.reason;
    } catch {
      if (attached && atBoundary) {
        const errorText = signal.aborted
          ? "Background answer stopped or timed out."
          : "Could not finish this answer. Please retry.";
        send(
          encode.encode(
            "data: " +
              JSON.stringify({ type: "error", errorText }) +
              "\n\ndata: [DONE]\n\n",
          ),
        );
      } else if (attached) {
        output.error(new Error("Answer stream interrupted"));
        attached = false;
      }
    } finally {
      clearInterval(timer);
      signal.removeEventListener("abort", abort);
      reader.releaseLock();
      if (attached) output.close();
    }
  })();
  return { body, done };
}
