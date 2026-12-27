import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { streamText } from "ai";
import { createProviderFetch } from "@/lib/ai/provider-fetch";
import { isRetryableAIError } from "@/lib/ai/model-router";

import { createModelFallbackStream } from "./stream-fallback.ts";

type TestChunk = {
  type: string;
  delta?: string;
  errorText?: string;
  marker?: string;
  reason?: string;
};

for (const status of [413, 429]) {
  test(`an SDK ${status} free-provider quota rejection falls back before output`, async () => {
    let requests = 0;
    let attemptError: unknown;
    const server = createServer((_request, response) => {
      requests += 1;
      if (requests === 1) {
        response.writeHead(status, { "Content-Type": "application/json", "Connection": "close" });
        response.end(JSON.stringify({ error: { message: status === 413 ? "Request too large for tokens per minute" : "Rate limit reached", type: "quota_error" } }));
        return;
      }
      response.writeHead(200, { "Content-Type": "text/event-stream", "Connection": "close" });
      response.end([
        { id: "healthy", choices: [{ index: 0, delta: { content: "Ready" }, finish_reason: null }] },
        { id: "healthy", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
      ].map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n");
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const provider = createOpenAICompatible({ name: "test", baseURL: `http://127.0.0.1:${address.port}/v1` });
    try {
      const chunks = await collectChunks(createModelFallbackStream({
        maxAttempts: 2,
        createAttempt: async attempt => {
          attemptError = undefined;
          return {
            id: String(attempt),
            stream: streamText({ model: provider.chatModel("test"), prompt: "Ready?", maxRetries: 0,
              onError: ({ error }) => { attemptError = error; },
            }).toUIMessageStream(),
            getError: () => attemptError,
          };
        },
        shouldRetry: error => isRetryableAIError(error),
      }));
      assert.equal(requests, 2);
      assert.equal(chunks.filter(chunk => chunk.type === "text-delta").map(chunk => chunk.delta).join(""), "Ready");
      assert.equal(chunks.some(chunk => chunk.type === "error"), false);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
}

test("an actual SDK timeout can fall back to a healthy streaming endpoint", { timeout: 10000 }, async () => {
  let timeoutRequests = 0;
  let healthyRequests = 0;
  const timeoutServer = createServer((_request, _response) => {
    timeoutRequests += 1;
    // Simulate a provider that never sends headers.
  });
  const healthyServer = createServer((_request, response) => {
    healthyRequests += 1;
    response.writeHead(200, { "Content-Type": "text/event-stream", "Connection": "close" });
    response.end([
      { id: "healthy", choices: [{ index: 0, delta: { role: "assistant", content: "Ready" }, finish_reason: null }] },
      { id: "healthy", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
    ].map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n");
  });
  await Promise.all([
    new Promise<void>(resolve => timeoutServer.listen(0, "127.0.0.1", resolve)),
    new Promise<void>(resolve => healthyServer.listen(0, "127.0.0.1", resolve)),
  ]);
  const timeoutAddress = timeoutServer.address();
  const healthyAddress = healthyServer.address();
  assert.ok(timeoutAddress && typeof timeoutAddress !== "string");
  assert.ok(healthyAddress && typeof healthyAddress !== "string");
  const requestController = new AbortController();
  try {
    const chunks = await collectChunks(createModelFallbackStream({
      maxAttempts: 2,
      abortSignal: requestController.signal,
      createAttempt: async attempt => {
        const port = attempt === 0 ? timeoutAddress.port : healthyAddress.port;
        const provider = createOpenAICompatible({
          name: "test",
          baseURL: `http://127.0.0.1:${port}/v1`,
          fetch: createProviderFetch(attempt === 0 ? 500 : 5000),
        });
        return {
          id: String(attempt),
          stream: streamText({ model: provider.chatModel("test-model"), prompt: "Ready?", maxRetries: 0, abortSignal: requestController.signal, onError: () => {} }).toUIMessageStream(),
        };
      },
      shouldRetry: () => true,
    }));
    assert.equal(timeoutRequests, 1);
    assert.equal(healthyRequests, 1);
    assert.equal(chunks.filter(chunk => chunk.type === "text-delta").map(chunk => chunk.delta).join(""), "Ready");
    assert.equal(chunks.some(chunk => chunk.type === "abort" || chunk.type === "error"), false);
  } finally {
    timeoutServer.closeAllConnections();
    healthyServer.closeAllConnections();
    await Promise.all([
      new Promise<void>((resolve, reject) => timeoutServer.close(error => error ? reject(error) : resolve())),
      new Promise<void>((resolve, reject) => healthyServer.close(error => error ? reject(error) : resolve())),
    ]);
  }
});

test("provider timeout before output retries but a user Stop does not", async () => {
  for (const stoppedByUser of [false, true]) {
    const requestController = new AbortController();
    let attempts = 0;
    const chunks = await collectChunks(createModelFallbackStream<TestChunk>({
      maxAttempts: 2,
      abortSignal: requestController.signal,
      createAttempt: async () => {
        attempts += 1;
        if (attempts === 1) {
          if (stoppedByUser) requestController.abort();
          return { id: "slow", stream: streamChunks([{ type: "start" }, { type: "abort", reason: "Provider timeout" }]) };
        }
        return { id: "healthy", stream: streamChunks([{ type: "text-delta", delta: "Ready" }, { type: "finish" }]) };
      },
      shouldRetry: () => true,
    }));
    assert.equal(attempts, stoppedByUser ? 1 : 2);
    assert.equal(chunks.some(chunk => chunk.delta === "Ready"), !stoppedByUser);
    assert.equal(chunks.some(chunk => chunk.type === "abort"), stoppedByUser);
  }
});

test("Stop between failed attempts prevents a new provider request", async () => {
  const requestController = new AbortController();
  let attempts = 0;
  const chunks = await collectChunks(createModelFallbackStream<TestChunk>({
    maxAttempts: 3,
    abortSignal: requestController.signal,
    createAttempt: async () => {
      attempts += 1;
      return { id: "failed", stream: streamChunks([{ type: "error", errorText: "Service unavailable" }]) };
    },
    onAttemptFailure: () => requestController.abort(),
    shouldRetry: () => true,
  }));
  assert.equal(attempts, 1);
  assert.equal(chunks.at(-1)?.type, "abort");
});

function streamChunks(chunks: TestChunk[]) {
  return new ReadableStream<TestChunk>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
}

async function collectChunks(stream: ReadableStream<TestChunk>) {
  const chunks: TestChunk[] = [];
  const reader = stream.getReader();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }

  return chunks;
}

test("createModelFallbackStream retries a model error before assistant output", async () => {
  let attempts = 0;
  const failedModels: string[] = [];

  const chunks = await collectChunks(
    createModelFallbackStream<TestChunk>({
      maxAttempts: 3,
      createAttempt: async () => {
        attempts += 1;
        if (attempts === 1) {
          const failure = new Error("Internal server error");
          return {
            id: "nemotron-lightning",
            stream: streamChunks([
              { type: "start", marker: "primary-start" },
              { type: "start-step" },
              { type: "error", errorText: failure.message },
            ]),
            getError: () => failure,
          };
        }

        return {
          id: "mistral-small",
          stream: streamChunks([
            { type: "start", marker: "fallback-start" },
            { type: "text-start" },
            { type: "text-delta", delta: "Rearvy is using a healthy fallback." },
            { type: "text-end" },
            { type: "finish" },
          ]),
        };
      },
      shouldRetry: () => true,
      onAttemptFailure: ({ attempt }) => {
        failedModels.push(attempt.id);
      },
    })
  );

  assert.equal(attempts, 2);
  assert.deepEqual(failedModels, ["nemotron-lightning"]);
  assert.deepEqual(
    chunks.map((chunk) => chunk.marker).filter(Boolean),
    ["fallback-start"]
  );
  assert.equal(
    chunks.find((chunk) => chunk.type === "text-delta")?.delta,
    "Rearvy is using a healthy fallback."
  );
  assert.equal(chunks.some((chunk) => chunk.type === "error"), false);
});

test("createModelFallbackStream does not replay after visible output", async () => {
  let attempts = 0;

  const chunks = await collectChunks(
    createModelFallbackStream<TestChunk>({
      maxAttempts: 3,
      createAttempt: async () => {
        attempts += 1;
        return {
          id: "partially-streamed-model",
          stream: streamChunks([
            { type: "start" },
            { type: "text-start" },
            { type: "text-delta", delta: "Partial answer" },
            { type: "error", errorText: "Connection reset" },
          ]),
        };
      },
      shouldRetry: () => true,
    })
  );

  assert.equal(attempts, 1);
  assert.deepEqual(
    chunks.filter((chunk) => chunk.type === "text-delta").map((chunk) => chunk.delta),
    ["Partial answer"]
  );
  assert.equal(chunks.at(-1)?.type, "error");
});

test("createModelFallbackStream treats an empty finished turn as retryable", async () => {
  let attempts = 0;

  const chunks = await collectChunks(
    createModelFallbackStream<TestChunk>({
      maxAttempts: 2,
      createAttempt: async () => {
        attempts += 1;
        return attempts === 1
          ? {
              id: "empty-model",
              stream: streamChunks([
                { type: "start", marker: "empty-start" },
                { type: "start-step" },
                { type: "finish-step" },
                { type: "finish" },
              ]),
            }
          : {
              id: "healthy-model",
              stream: streamChunks([
                { type: "start", marker: "healthy-start" },
                { type: "text-delta", delta: "Complete answer" },
                { type: "finish" },
              ]),
            };
      },
      shouldRetry: () => true,
    })
  );

  assert.equal(attempts, 2);
  assert.deepEqual(
    chunks.map((chunk) => chunk.marker).filter(Boolean),
    ["healthy-start"]
  );
  assert.equal(chunks.find((chunk) => chunk.type === "text-delta")?.delta, "Complete answer");
});
