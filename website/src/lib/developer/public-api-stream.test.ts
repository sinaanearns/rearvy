import assert from "node:assert/strict";
import test from "node:test";

import { createOpenAITextEventStream } from "./public-api-stream";

test("converts a text stream into OpenAI-compatible SSE chunks", async () => {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("hel"));
      controller.enqueue(new TextEncoder().encode("lo"));
      controller.close();
    },
  });

  const output = await new Response(
    createOpenAITextEventStream(source, {
      id: "chatcmpl_test",
      model: "rearvy",
      created: 123,
    })
  ).text();

  assert.match(output, /"role":"assistant"/);
  assert.match(output, /"content":"hel"/);
  assert.match(output, /"content":"lo"/);
  assert.match(output, /"finish_reason":"stop"/);
  assert.ok(output.endsWith("data: [DONE]\n\n"));
});

test("cancels the upstream stream when the caller cancels", async () => {
  let cancelled = false;
  const source = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new TextEncoder().encode("chunk"));
    },
    cancel() {
      cancelled = true;
    },
  });
  const output = createOpenAITextEventStream(source, {
    id: "chatcmpl_test",
    model: "rearvy",
    created: 123,
  });
  await output.cancel();
  assert.equal(cancelled, true);
});
