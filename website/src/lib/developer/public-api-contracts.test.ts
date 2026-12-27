import assert from "node:assert/strict";
import test from "node:test";

import {
  PublicApiValidationError,
  normalizeAutomationCreateInput,
  normalizeAutomationPatchInput,
  parseChatCompletionRequest,
  parseEmbeddingRequest,
  parseImageGenerationRequest,
  parseKnowledgeIngestRequest,
  parseKnowledgeSearchRequest,
  parseNvidiaImageResponse,
  parseToolExecutionRequest,
} from "./public-api-contracts.ts";

test("chat completions preserve text messages and bounded generation settings", () => {
  const parsed = parseChatCompletionRequest({
    model: "rearvy",
    messages: [
      { role: "system", content: "Return concise code." },
      { role: "user", content: "Write a parser." },
    ],
    temperature: 9,
    max_tokens: 99_999,
    stream: true,
  });

  assert.equal(parsed.model, "rearvy");
  assert.equal(parsed.temperature, 2);
  assert.equal(parsed.maxOutputTokens, 8192);
  assert.equal(parsed.stream, true);
  assert.equal(parsed.hasImageInput, false);
  assert.deepEqual(parsed.rearvy.tools, { enabled: false, allowed: null });
});

test("chat completions accept bounded image data and enable vision routing", () => {
  const parsed = parseChatCompletionRequest({
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "What is in this image?" },
          {
            type: "image_url",
            image_url: { url: "data:image/png;base64,aGVsbG8=" },
          },
        ],
      },
    ],
  });

  assert.equal(parsed.hasImageInput, true);
  const message = parsed.messages[0];
  assert.ok(Array.isArray(message.content));
  assert.equal(message.content[1]?.type, "image");
});

test("chat completions reject unsafe image schemes", () => {
  assert.throws(
    () =>
      parseChatCompletionRequest({
        messages: [
          {
            role: "user",
            content: [
              { type: "image_url", image_url: { url: "file:///etc/passwd" } },
            ],
          },
        ],
      }),
    (error: unknown) =>
      error instanceof PublicApiValidationError && error.code === "invalid_image_url"
  );
  assert.throws(
    () =>
      parseChatCompletionRequest({
        messages: [
          {
            role: "user",
            content: [
              { type: "image_url", image_url: { url: "https://127.0.0.1/private.png" } },
            ],
          },
        ],
      }),
    (error: unknown) =>
      error instanceof PublicApiValidationError && error.code === "invalid_image_url"
  );
});

test("Rearvy chat options explicitly enable safe tools and tenant knowledge", () => {
  const parsed = parseChatCompletionRequest({
    messages: [{ role: "user", content: "Summarize our launch notes." }],
    rearvy: {
      tools: { enabled: true, allowed: ["searchMemories", "searchWeb"] },
      knowledge: { enabled: true, project_id: "project-1", limit: 99 },
    },
  });

  assert.deepEqual(parsed.rearvy.tools, {
    enabled: true,
    allowed: ["searchMemories", "searchWeb"],
  });
  assert.deepEqual(parsed.rearvy.knowledge, {
    enabled: true,
    projectId: "project-1",
    limit: 5,
    audience: null,
  });
});

test("embedding requests support one or many inputs with retrieval modes", () => {
  const parsed = parseEmbeddingRequest({
    input: ["first", "second"],
    input_type: "passage",
  });

  assert.deepEqual(parsed.inputs, ["first", "second"]);
  assert.equal(parsed.inputType, "passage");
});

test("knowledge ingestion is text-only, bounded, and normalized", () => {
  const parsed = parseKnowledgeIngestRequest({
    title: "  Launch notes  ",
    text: "  Ship the API.  ",
    project_id: "project-1",
  });

  assert.equal(parsed.title, "Launch notes");
  assert.equal(parsed.text, "Ship the API.");
  assert.equal(parsed.sourceType, "text");
  assert.equal(parsed.projectId, "project-1");
});

test("knowledge audience is opt-in and limited to team or public", () => {
  const chat = (audience: unknown) =>
    parseChatCompletionRequest({ messages: [{ role: "user", content: "hi" }], rearvy: { knowledge: { enabled: true, audience } } });
  assert.equal(chat("public").rearvy.knowledge.audience, "public");
  assert.equal(chat("team").rearvy.knowledge.audience, "team");
  assert.throws(() => chat("owner"));
  assert.equal(parseKnowledgeSearchRequest({ query: "hours", audience: "public" }).audience, "public");
  assert.equal(parseKnowledgeSearchRequest({ query: "hours" }).audience, null);
});

test("knowledge search never exceeds the product RAG K=5 boundary", () => {
  const parsed = parseKnowledgeSearchRequest({ query: "launch", limit: 100 });
  assert.equal(parsed.limit, 5);
});

test("direct tool execution only accepts a tool name and JSON object arguments", () => {
  assert.deepEqual(
    parseToolExecutionRequest({ tool: "searchWeb", arguments: { query: "Rearvy" } }),
    { toolName: "searchWeb", arguments: { query: "Rearvy" } }
  );
  assert.throws(() => parseToolExecutionRequest({ tool: "searchWeb", arguments: [] }));
});

test("public automations are always approval-gated and cannot enable trusted execution", () => {
  const parsed = normalizeAutomationCreateInput({
    name: "Daily briefing",
    task: "Prepare a daily briefing",
    schedule: "0 9 * * *",
    timezone: "UTC",
    approval_required: false,
    auto_execute_enabled: true,
    trusted_scope: "trusted",
  });

  assert.equal(parsed.approvalRequired, true);
  assert.equal(parsed.autoExecuteEnabled, false);
  assert.equal(parsed.trustedScope, "none");
});

test("automation patches preserve the API approval boundary", () => {
  assert.deepEqual(
    normalizeAutomationPatchInput({
      name: "Daily digest",
      is_enabled: false,
      approval_required: false,
      auto_execute_enabled: true,
      trusted_scope: "trusted",
    }),
    {
      name: "Daily digest",
      isEnabled: false,
      approvalRequired: true,
      autoExecuteEnabled: false,
      trustedScope: "none",
    }
  );
});

test("image generation requests use the supported NVIDIA contract", () => {
  const parsed = parseImageGenerationRequest({
    prompt: "A glass office above a forest",
    size: "1792x1024",
    n: 1,
    response_format: "b64_json",
  });

  assert.equal(parsed.aspectRatio, "16:9");
  assert.equal(parsed.steps, 30);
  assert.equal(parsed.responseFormat, "b64_json");
});

test("NVIDIA image responses are validated before reaching API callers", () => {
  assert.deepEqual(
    parseNvidiaImageResponse({
      artifacts: [{ base64: "ZmFrZS1pbWFnZQ==", seed: 42, finishReason: "SUCCESS" }],
    }),
    [{ b64Json: "ZmFrZS1pbWFnZQ==", seed: 42 }]
  );

  assert.throws(
    () => parseNvidiaImageResponse({ artifacts: [{ finishReason: "SUCCESS" }] }),
    (error: unknown) =>
      error instanceof PublicApiValidationError && error.code === "invalid_provider_response"
  );
});
