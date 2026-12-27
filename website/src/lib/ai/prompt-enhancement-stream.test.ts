import assert from "node:assert/strict";
import test from "node:test";
import { createPromptEnhancementStreamResponse } from "./prompt-enhancement-stream";
import type { AIStreamTextResult } from "./model-router";
import { PromptEnhancementEventSchema } from "./prompt-enhancement";

type Part = { type: string; text?: string; finishReason?: string };
async function* parts(values: Part[]): AIStreamTextResult["fullStream"] {
  for (const value of values) yield value;
}
async function events(response: Response) {
  return (await response.text()).trim().split("\n").filter(Boolean)
    .map((line) => PromptEnhancementEventSchema.parse(JSON.parse(line)));
}

test("improved text starts streaming before generation finishes and ends with validated text", async () => {
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => { finish = resolve; });
  const response = createPromptEnhancementStreamResponse({
    signal: new AbortController().signal,
    generate: async () => (async function* () {
      yield { type: "text-delta", text: '{"prompt":"Draft a' };
      await finished;
      yield { type: "text-delta", text: ' concise email.\\nKeep \\"Hello\\" and café unchanged."}' };
    })(),
  });
  assert.match(response.headers.get("Content-Type") ?? "", /application\/x-ndjson/);
  const reader = response.body!.getReader();
  try {
    const first = await reader.read();
    assert.deepEqual(JSON.parse(new TextDecoder().decode(first.value)), { type: "delta", text: "Draft a" });
    finish();
    let rest = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      rest += new TextDecoder().decode(value);
    }
    const frames = rest.trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(frames.at(-1), { type: "complete", text: 'Draft a concise email.\nKeep "Hello" and café unchanged.' });
  } finally {
    finish();
    await reader.cancel();
  }
});

test("reasoning parts and leaked reasoning are never streamed into the draft", async () => {
  const response = createPromptEnhancementStreamResponse({
    signal: new AbortController().signal,
    generate: async () => parts([
      { type: "reasoning-delta", text: "Private reasoning" },
      { type: "text-delta", text: '<think>{"prompt":"not the answer"}</think>' },
      { type: "text-delta", text: '\n{"prompt":"Summarize the report."}' },
    ]),
  });
  assert.deepEqual(await events(response), [{ type: "complete", text: "Summarize the report." }]);
});

test("malformed, truncated and failed model outputs never become completed drafts", async () => {
  for (const values of [
    [{ type: "text-delta", text: '{"prompt":"Partial text' }],
    [{ type: "text-delta", text: '{"prompt":[]}' }],
    [{ type: "text-delta", text: '{"prompt":"Draft"}' }, { type: "error" }],
    [{ type: "text-delta", text: '{"prompt":"Draft"}' }, { type: "finish", finishReason: "length" }],
  ]) {
    const response = createPromptEnhancementStreamResponse({
      signal: new AbortController().signal,
      generate: async () => parts(values),
    });
    const frames = await events(response);
    assert.equal(frames.some((frame) => frame.type === "complete"), false);
    assert.equal(frames.at(-1)?.type, "error");
  }
});

test("cancelling the response aborts its provider generation", async () => {
  let providerSignal: AbortSignal | undefined;
  const response = createPromptEnhancementStreamResponse({
    signal: new AbortController().signal,
    generate: async (signal) => {
      providerSignal = signal;
      return (async function* () {
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      })();
    },
  });
  await response.body!.cancel();
  assert.equal(providerSignal?.aborted, true);
});

test("a stalled generation stops within its time budget", async () => {
  let providerSignal: AbortSignal | undefined;
  const response = createPromptEnhancementStreamResponse({
    signal: new AbortController().signal,
    timeoutMs: 10,
    generate: async (signal) => {
      providerSignal = signal;
      return (async function* () {
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      })();
    },
  });
  const frames = await events(response);
  assert.equal(providerSignal?.aborted, true);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].type, "error");
});
