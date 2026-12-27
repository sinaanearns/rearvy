import test from "node:test";
import assert from "node:assert/strict";

import {
  collectAskUserAnswerUpdates,
  keepOnlyLatestImages,
  normalizeStoredParts,
  repairAssistantMessagesForModelReplay,
  sanitizeOutboundModelMessages,
  settleSupersededAskUserParts,
} from "./message-normalization.ts";

test("normalizeStoredParts preserves pending askUser tool calls", () => {
  const parts = normalizeStoredParts([
    {
      type: "tool-call",
      toolCallId: "ask-1",
      toolName: "askUser",
      args: { prompt: " Which service\nshould I use? " },
    },
  ]);

  assert.deepEqual(parts, [
    {
      type: "dynamic-tool",
      toolCallId: "ask-1",
      toolName: "askUser",
      input: {
        kind: "clarification",
        prompt: "Which service should I use?",
        allowSkip: true,
        sensitive: false,
      },
      state: "input-available",
    },
  ]);
});
test("normalizeStoredParts falls back to legacy askUser prompt fields", () => {
  const parts = normalizeStoredParts([
    {
      type: "dynamic-tool",
      toolCallId: "ask-1",
      toolName: "askUser",
      input: { question: " Which service\nshould I use? " },
      state: "input-available",
    },
  ]);

  assert.deepEqual(parts, [
    {
      type: "dynamic-tool",
      toolCallId: "ask-1",
      toolName: "askUser",
      input: { prompt: "Which service should I use?" },
      state: "input-available",
    },
  ]);
});

test("normalizeStoredParts preserves completed askUser tool output", () => {
  const parts = normalizeStoredParts([
    {
      type: "tool-call",
      toolCallId: "ask-1",
      toolName: "askUser",
      args: { prompt: "Which service should I use?" },
    },
    {
      type: "tool-result",
      toolCallId: "ask-1",
      toolName: "askUser",
      result: {
        status: "answered",
        answer: " Use\nexample.com ",
        respondedAt: "not a date",
      },
    },
  ]);

  assert.deepEqual(parts, [
    {
      type: "dynamic-tool",
      toolCallId: "ask-1",
      toolName: "askUser",
      input: {
        kind: "clarification",
        prompt: "Which service should I use?",
        allowSkip: true,
        sensitive: false,
      },
      state: "output-available",
      output: { status: "answered", answer: "Use example.com" },
    },
  ]);
});

test("normalizeStoredParts falls back for invalid askUser output", () => {
  const parts = normalizeStoredParts([
    {
      type: "dynamic-tool",
      toolCallId: "ask-1",
      toolName: "askUser",
      input: { prompt: "Which service should I use?" },
      state: "output-available",
      output: { status: "done", answer: "Use example.com" },
    },
  ]);

  assert.deepEqual(parts, [
    {
      type: "dynamic-tool",
      toolCallId: "ask-1",
      toolName: "askUser",
      input: {
        kind: "clarification",
        prompt: "Which service should I use?",
        allowSkip: true,
        sensitive: false,
      },
      state: "output-available",
      output: { status: "skipped" },
    },
  ]);
});

test("normalizeStoredParts preserves providerExecuted on completed tool output", () => {
  const parts = normalizeStoredParts([
    {
      type: "tool-call",
      toolCallId: "media-1",
      toolName: "generateMedia",
      args: { mode: "image", prompt: "Logo" },
      providerExecuted: true,
    },
    {
      type: "tool-result",
      toolCallId: "media-1",
      toolName: "generateMedia",
      result: { ok: true, images: ["https://example.com/logo.png"] },
      providerExecuted: true,
    },
  ]);

  assert.deepEqual(parts, [
    {
      type: "dynamic-tool",
      toolCallId: "media-1",
      toolName: "generateMedia",
      input: { mode: "image", prompt: "Logo" },
      state: "output-available",
      output: { ok: true, images: ["https://example.com/logo.png"] },
      providerExecuted: true,
    },
  ]);
});

test("normalizeStoredParts preserves pending requestBrowserConnection tool calls", () => {
  const parts = normalizeStoredParts([
    {
      type: "tool-call",
      toolCallId: "browser-1",
      toolName: "requestBrowserConnection",
      args: {
        task: " Sign up\nfor example.com ",
        reason: " Need browser\tcontrol. ",
        preferredMethod: "cdp-direct",
      },
    },
  ]);

  assert.deepEqual(parts, [
    {
      type: "dynamic-tool",
      toolCallId: "browser-1",
      toolName: "requestBrowserConnection",
      input: {
        task: "Sign up for example.com",
        reason: "Need browser control.",
        preferredMethod: "cdp-direct",
        allowedMethods: ["cdp-direct", "extension-relay"],
        requireFunctionalControl: true,
      },
      state: "input-available",
    },
  ]);
});

test("normalizeStoredParts falls back to legacy requestedAction browser input", () => {
  const parts = normalizeStoredParts([
    {
      type: "dynamic-tool",
      toolCallId: "browser-1",
      toolName: "requestBrowserConnection",
      input: {
        requestedAction: " Open Shopify\nsignup ",
      },
      state: "input-available",
    },
  ]);

  assert.deepEqual(parts, [
    {
      type: "dynamic-tool",
      toolCallId: "browser-1",
      toolName: "requestBrowserConnection",
      input: {
        task: "Open Shopify signup",
      },
      state: "input-available",
    },
  ]);
});

test("normalizeStoredParts preserves completed requestBrowserConnection output", () => {
  const parts = normalizeStoredParts([
    {
      type: "tool-call",
      toolCallId: "browser-1",
      toolName: "requestBrowserConnection",
      args: {
        task: "Sign up for example.com",
        preferredMethod: "cdp-direct",
      },
    },
    {
      type: "tool-result",
      toolCallId: "browser-1",
      toolName: "requestBrowserConnection",
      result: {
        status: "connected",
        method: "cdp-direct",
      },
    },
  ]);

  assert.deepEqual(parts, [
    {
      type: "dynamic-tool",
      toolCallId: "browser-1",
      toolName: "requestBrowserConnection",
      input: {
        task: "Sign up for example.com",
        preferredMethod: "cdp-direct",
        allowedMethods: ["cdp-direct", "extension-relay"],
        requireFunctionalControl: true,
      },
      state: "output-available",
      output: {
        status: "connected",
        method: "cdp-direct",
      },
    },
  ]);
});

test("normalizeStoredParts sanitizes completed requestBrowserConnection output", () => {
  const parts = normalizeStoredParts([
    {
      type: "tool-call",
      toolCallId: "browser-1",
      toolName: "requestBrowserConnection",
      args: {
        task: "Sign up for example.com",
        preferredMethod: "cdp-direct",
      },
    },
    {
      type: "tool-result",
      toolCallId: "browser-1",
      toolName: "requestBrowserConnection",
      result: {
        status: "connected",
        method: "cdp-direct",
        message: " Connected\n ",
        connectedBrowser: {
          name: " Chrome\nCanary ",
          webSocketDebuggerUrl: "https://example.com/devtools/browser/test",
        },
        connectionMetadata: {
          port: 9222,
          relayPort: 70000,
          extensionId: " rearvy-extension\t ",
          unexpected: "value",
        },
        respondedAt: "not a date",
      },
    },
  ]);

  assert.deepEqual(parts, [
    {
      type: "dynamic-tool",
      toolCallId: "browser-1",
      toolName: "requestBrowserConnection",
      input: {
        task: "Sign up for example.com",
        preferredMethod: "cdp-direct",
        allowedMethods: ["cdp-direct", "extension-relay"],
        requireFunctionalControl: true,
      },
      state: "output-available",
      output: {
        status: "connected",
        method: "cdp-direct",
        message: "Connected",
        connectedBrowser: {
          name: "Chrome Canary",
        },
        connectionMetadata: {
          port: 9222,
          extensionId: "rearvy-extension",
        },
      },
    },
  ]);
});

test("normalizeStoredParts falls back for invalid stored requestBrowserConnection output", () => {
  const parts = normalizeStoredParts([
    {
      type: "dynamic-tool",
      toolCallId: "browser-1",
      toolName: "requestBrowserConnection",
      input: { task: "Sign up for example.com" },
      state: "output-available",
      output: {
        status: "done",
        method: "cdp-direct",
      },
    },
  ]);

  assert.deepEqual(parts, [
    {
      type: "dynamic-tool",
      toolCallId: "browser-1",
      toolName: "requestBrowserConnection",
      input: {
        task: "Sign up for example.com",
        preferredMethod: "cdp-direct",
        allowedMethods: ["cdp-direct", "extension-relay"],
        requireFunctionalControl: true,
      },
      state: "output-available",
      output: {
        status: "failed",
        message: "Browser connection returned an invalid response.",
      },
    },
  ]);
});

test("repairAssistantMessagesForModelReplay keeps answered askUser parts", () => {
  const messages = repairAssistantMessagesForModelReplay([
    {
      id: "assistant-1",
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolCallId: "ask-1",
          toolName: "askUser",
          input: { prompt: "Which service should I use?" },
          state: "output-available",
          output: { status: "answered", answer: "Use example.com" },
        },
      ],
    },
  ]);

  assert.equal(messages.length, 1);
  assert.deepEqual((messages[0] as Record<string, unknown>).parts, [
    {
      type: "dynamic-tool",
      toolCallId: "ask-1",
      toolName: "askUser",
      input: { prompt: "Which service should I use?" },
      state: "output-available",
      output: { status: "answered", answer: "Use example.com" },
    },
  ]);
});

test("repairAssistantMessagesForModelReplay keeps connected browser connection parts", () => {
  const messages = repairAssistantMessagesForModelReplay([
    {
      id: "assistant-1",
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolCallId: "browser-1",
          toolName: "requestBrowserConnection",
          input: { task: "Sign up for example.com" },
          state: "output-available",
          output: { status: "connected", method: "extension-relay" },
        },
      ],
    },
  ]);

  assert.equal(messages.length, 1);
  assert.deepEqual((messages[0] as Record<string, unknown>).parts, [
    {
      type: "dynamic-tool",
      toolCallId: "browser-1",
      toolName: "requestBrowserConnection",
      input: { task: "Sign up for example.com" },
      state: "output-available",
      output: { status: "connected", method: "extension-relay" },
    },
  ]);
});

test("sanitizeOutboundModelMessages strips reasoning_content and internal thinking parts", () => {
  const input = [
    {
      role: "user",
      content: [{ type: "text", text: "Create a website" }],
    },
    {
      role: "assistant",
      reasoning_content: "Let me check the directory...",
      thought: "Internal chain of thought",
      content: [
        { type: "reasoning", text: "Thinking step..." },
        { type: "text", text: "Here is your website plan." },
      ],
    },
  ];

  const sanitized = sanitizeOutboundModelMessages(input as any);

  assert.equal(sanitized.length, 2);
  const assistantMsg = sanitized[1] as Record<string, unknown>;
  assert.equal(assistantMsg.reasoning_content, undefined);
  assert.equal(assistantMsg.thought, undefined);
  assert.deepEqual(assistantMsg.content, [
    { type: "text", text: "Here is your website plan." },
  ]);
});

const askUserToolCall = {
  type: "tool-call",
  toolCallId: "ask-1",
  toolName: "askUser",
  input: { prompt: "Daily or hourly?" },
};

const askUserToolResult = {
  type: "tool-result",
  toolCallId: "ask-1",
  toolName: "askUser",
  output: { type: "json", value: { status: "answered", choice: "daily" } },
};

test("sanitizeOutboundModelMessages keeps a trailing tool result so the model sees the answer", () => {
  const sanitized = sanitizeOutboundModelMessages([
    { role: "user", content: [{ type: "text", text: "Set up the cron" }] },
    {
      role: "assistant",
      content: [{ type: "text", text: "Hobby runs crons daily." }, askUserToolCall],
    },
    { role: "tool", content: [askUserToolResult] },
  ] as any);

  assert.deepEqual(
    sanitized.map((message) => message.role),
    ["user", "assistant", "tool"]
  );
  assert.deepEqual((sanitized[1] as { content: unknown[] }).content[1], askUserToolCall);
  assert.deepEqual((sanitized[2] as { content: unknown[] }).content, [askUserToolResult]);
});

test("sanitizeOutboundModelMessages still drops a tool result that a user message follows", () => {
  const sanitized = sanitizeOutboundModelMessages([
    {
      role: "assistant",
      content: [{ type: "text", text: "Hobby runs crons daily." }, askUserToolCall],
    },
    { role: "tool", content: [askUserToolResult] },
    { role: "user", content: [{ type: "text", text: "Show revenue instead" }] },
  ] as any);

  assert.deepEqual(
    sanitized.map((message) => message.role),
    ["assistant", "user"]
  );
  assert.deepEqual((sanitized[0] as { content: unknown[] }).content, [
    { type: "text", text: "Hobby runs crons daily." },
  ]);
});

test("sanitizeOutboundModelMessages drops a trailing tool result with no matching call", () => {
  const sanitized = sanitizeOutboundModelMessages([
    { role: "assistant", content: [{ type: "text", text: "Done." }] },
    { role: "tool", content: [askUserToolResult] },
  ] as any);

  assert.deepEqual(
    sanitized.map((message) => message.role),
    ["assistant"]
  );
});

function pendingAskUserPart(toolCallId = "ask-1") {
  return {
    type: "dynamic-tool",
    toolCallId,
    toolName: "askUser",
    input: { prompt: "Daily or hourly?" },
    state: "input-available",
  };
}

test("settleSupersededAskUserParts records an unanswered question as skipped once the chat moves on", () => {
  const [assistant, user] = settleSupersededAskUserParts([
    {
      role: "assistant",
      parts: [{ type: "text", text: "Hobby runs crons daily." }, pendingAskUserPart()],
    },
    { role: "user", parts: [{ type: "text", text: "Show revenue instead" }] },
  ]) as Array<{ parts: Array<Record<string, unknown>> }>;

  assert.equal(assistant.parts[1].state, "output-available");
  assert.deepEqual(assistant.parts[1].output, { status: "skipped" });
  assert.deepEqual(user.parts, [{ type: "text", text: "Show revenue instead" }]);
});

test("settleSupersededAskUserParts starts a new step after a settled question with later text", () => {
  const [assistant] = settleSupersededAskUserParts([
    {
      role: "assistant",
      parts: [pendingAskUserPart(), { type: "text", text: "Continuing anyway." }],
    },
    { role: "user", parts: [{ type: "text", text: "ok" }] },
  ]) as Array<{ parts: Array<Record<string, unknown>> }>;

  assert.deepEqual(
    assistant.parts.map((part) => part.type),
    ["dynamic-tool", "step-start", "text"]
  );
});

test("settleSupersededAskUserParts leaves the newest question and finished parts alone", () => {
  const answered = {
    ...pendingAskUserPart("ask-0"),
    state: "output-available",
    output: { status: "answered", answer: "Daily" },
  };
  const streaming = { ...pendingAskUserPart("ask-2"), state: "input-streaming" };
  const messages = [
    { role: "assistant", parts: [answered, streaming] },
    { role: "user", parts: [{ type: "text", text: "Next" }] },
    { role: "assistant", parts: [pendingAskUserPart("ask-3")] },
  ];

  const settled = settleSupersededAskUserParts(messages);

  assert.equal(settled[0], messages[0]);
  assert.equal(settled[2], messages[2]);
});

test("collectAskUserAnswerUpdates saves the reply onto the stored question", () => {
  const updates = collectAskUserAnswerUpdates({
    persistedMessages: [
      { id: "user-doc", role: "user", parts: [{ type: "text", text: "Set up the cron" }] },
      {
        id: "assistant-doc",
        role: "assistant",
        parts: [{ type: "text", text: "Hobby runs crons daily." }, pendingAskUserPart()],
      },
    ],
    incomingMessages: [
      {
        id: "client-assistant",
        role: "assistant",
        parts: [
          { type: "text", text: "Hobby runs crons daily." },
          {
            type: "tool-askUser",
            toolCallId: "ask-1",
            state: "output-available",
            input: { prompt: "Daily or hourly?" },
            output: {
              status: "answered",
              choice: " daily ",
              answer: "Change to daily",
              respondedAt: "2026-09-27T12:00:00.000Z",
            },
          },
        ],
      },
    ],
  });

  assert.equal(updates.length, 1);
  assert.equal(updates[0].id, "assistant-doc");
  const question = updates[0].parts[1] as Record<string, unknown>;
  assert.equal(question.state, "output-available");
  assert.deepEqual(question.output, {
    status: "answered",
    answer: "Change to daily",
    choice: "daily",
    respondedAt: "2026-09-27T12:00:00.000Z",
  });
});

test("collectAskUserAnswerUpdates upgrades legacy stored tool-call questions", () => {
  const updates = collectAskUserAnswerUpdates({
    persistedMessages: [
      {
        id: "legacy-doc",
        role: "assistant",
        parts: [
          {
            type: "tool-call",
            toolCallId: "ask-1",
            toolName: "askUser",
            args: { prompt: "Which store?" },
          },
        ],
      },
    ],
    incomingMessages: [
      {
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "askUser",
            toolCallId: "ask-1",
            state: "output-available",
            output: { status: "skipped" },
          },
        ],
      },
    ],
  });

  assert.deepEqual(updates[0]?.parts, [
    {
      type: "dynamic-tool",
      toolCallId: "ask-1",
      toolName: "askUser",
      input: {
        kind: "clarification",
        prompt: "Which store?",
        allowSkip: true,
        sensitive: false,
      },
      state: "output-available",
      output: { status: "skipped" },
    },
  ]);
});

test("collectAskUserAnswerUpdates ignores saved answers, malformed replies, and unsaved messages", () => {
  const updates = collectAskUserAnswerUpdates({
    persistedMessages: [
      {
        id: "answered-doc",
        role: "assistant",
        parts: [
          {
            ...pendingAskUserPart("ask-1"),
            state: "output-available",
            output: { status: "answered", answer: "Daily" },
          },
        ],
      },
      { id: "other-doc", role: "assistant", parts: [pendingAskUserPart("ask-2")] },
      { role: "assistant", parts: [pendingAskUserPart("ask-3")] },
    ],
    incomingMessages: [
      {
        role: "assistant",
        parts: [
          {
            type: "tool-askUser",
            toolCallId: "ask-1",
            state: "output-available",
            output: { status: "answered", answer: "Hourly" },
          },
          {
            type: "tool-askUser",
            toolCallId: "ask-2",
            state: "output-available",
            output: { status: "maybe" },
          },
          {
            type: "tool-askUser",
            toolCallId: "ask-3",
            state: "output-available",
            output: { status: "answered", answer: "Weekly" },
          },
        ],
      },
    ],
  });

  assert.deepEqual(updates, []);
});

test("only the most recent screenshot is sent to the model", () => {
  const image = { type: "image", image: "data:image/jpeg;base64,AA==" };
  const file = { type: "file", mediaType: "image/png", data: "AA==" };
  const messages = [
    { role: "user", content: [{ type: "text", text: "<image>\nwhat is this?" }, image] },
    { role: "assistant", content: [{ type: "text", text: "A terminal." }] },
    { role: "user", content: [{ type: "text", text: "<image>\nand now?" }, file] },
  ];
  const result = keepOnlyLatestImages(messages);
  const first = result[0].content as Array<{ type: string; text?: string }>;
  assert.equal(first.some((part) => part.type === "image"), false, "the older screenshot is gone");
  assert.ok(first.some((part) => part.type === "text" && part.text?.includes("not shown again")));
  assert.ok(first.every((part) => !part.text?.includes("<image>")), "its marker is removed too");
  assert.equal(result[1], messages[1], "other messages are untouched");
  assert.equal(result[2], messages[2], "the latest screenshot stays");
});

test("a message that carries several images keeps all of them, and a conversation without images is unchanged", () => {
  const two = [{ role: "user", content: [{ type: "text", text: "compare" }, { type: "image", image: "a" }, { type: "image", image: "b" }] }];
  assert.equal(keepOnlyLatestImages(two)[0], two[0]);
  const none = [{ role: "user", content: "hello" }, { role: "assistant", content: [{ type: "text", text: "hi" }] }];
  assert.equal(keepOnlyLatestImages(none), none);
});
