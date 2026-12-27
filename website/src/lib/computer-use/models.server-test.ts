import test from "node:test";
import assert from "node:assert/strict";
import { callComputerModel } from "./models";

test("grounding token cap, provider isolation and sanitized errors", async () => {
  const fetchOriginal = globalThis.fetch;
  const key = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-private-key";
  try {
    globalThis.fetch = async (url, options) => {
      assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
      const body = JSON.parse(String(options?.body));
      assert.equal(body.model, "bytedance/ui-tars-1.5-7b"); assert.equal(body.max_tokens, 1024);
      return Response.json({ choices: [{ message: { content: "(100, 100)" } }] });
    };
    const result = await callComputerModel("grounding", { max_tokens: 4096, model: "untrusted", messages: [] });
    assert.equal(result.choices[0].message.content, "(100, 100)");
    globalThis.fetch = async () => new Response("secret provider details", { status: 402 });
    await assert.rejects(callComputerModel("grounding", {}), error => error instanceof Error && /HTTP 402/.test(error.message) && !/secret/.test(error.message));
    globalThis.fetch = async () => Response.json({ choices: [{ message: { content: null, reasoning: "private reasoning" } }] });
    await assert.rejects(callComputerModel("grounding", {}), /no usable content/);
  } finally {
    globalThis.fetch = fetchOriginal;
    if (key === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = key;
  }
});
