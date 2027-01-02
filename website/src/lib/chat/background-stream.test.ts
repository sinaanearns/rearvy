import { test } from "node:test";
import { z } from "zod";
import assert from "node:assert/strict";
import { answerBudgetMs } from "../ai/answer-effort";
import { attachedTools, backgroundStream } from "./background-stream";
import { providerFetch } from "./desktop-provider";

test("Rearvy assigns effort by request, not a fixed wait", () => {
  assert.equal(answerBudgetMs("hello"), 0);
  assert.equal(answerBudgetMs("What is a business plan?"), 0);
  assert.equal(answerBudgetMs("Quick answer: compare vendors"), 0);
  assert.equal(answerBudgetMs("Review the code"), 120000);
  assert.equal(answerBudgetMs("Compare these vendors"), 300000);
  assert.equal(
    answerBudgetMs("Research, compare and recommend vendors"),
    600000,
  );
  assert.equal(answerBudgetMs("Take up to 10 minutes to check this"), 600000);
  assert.equal(answerBudgetMs("hello", true), 120000);
});

test("a detached answer cannot start desktop actions", () => {
  let called = 0;
  const tools = attachedTools(
    {
      sample: {
        inputSchema: z.object({}),
        execute: async () => {
          called++;
          return "ok";
        },
      },
    },
    () => {
      throw new Error("detached");
    },
  );
  assert.throws(
    () => tools.sample.execute!({}, { messages: [], toolCallId: "test" }),
    /detached/,
  );
  assert.equal(called, 0);
});

test("detaching a browser leaves the server reading to completion", async () => {
  let complete = false;
  let input!: ReadableStreamDefaultController<Uint8Array>;
  const source = new ReadableStream<Uint8Array>({
    start(c) {
      input = c;
    },
    cancel() {
      assert.fail("cancelled model on detach");
    },
  });
  const result = backgroundStream(source, new AbortController().signal);
  const read = result.body.getReader();
  assert.match(
    new TextDecoder().decode((await read.read()).value),
    /^: working/,
  );
  await read.cancel();
  result.done.then(() => {
    complete = true;
  });
  input.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
  input.close();
  await result.done;
  assert.ok(complete);
  assert.equal(source.locked, false);
});
test("deadline abort stops a stalled provider and ends the stream", async () => {
  const controller = new AbortController();
  let cancelled = false;
  const source = new ReadableStream<Uint8Array>({
    cancel() {
      cancelled = true;
    },
  });
  const result = backgroundStream(source, controller.signal);
  controller.abort();
  await result.done;
  assert.ok(cancelled);
  assert.match(await new Response(result.body).text(), /timed out/);
});
test("explicit stop uses the original signed-in destination and never resends the question", async (t) => {
  const id = crypto.randomUUID();
  const calls: RequestInit[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string, init: RequestInit) => {
      assert.equal(input, "/api/chat");
      calls.push(init);
      return new Response("answer", { headers: { "X-Rearvy-Background": id } });
    },
  );
  const stop = new AbortController();
  await providerFetch("/api/chat", {
    method: "POST",
    headers: { Authorization: "Bearer test" },
    body: "private question",
    signal: stop.signal,
  });
  stop.abort();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body, JSON.stringify({ cancelAnswer: id }));
  assert.equal(calls[1].headers, calls[0].headers);
  assert.ok(!calls[1].signal);
});
