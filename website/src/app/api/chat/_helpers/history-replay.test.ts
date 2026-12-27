import test from "node:test";
import assert from "node:assert/strict";
import { convertToModelMessages, type ModelMessage } from "ai";

import { normalizeIncomingMessagesForModel } from "../../../../lib/ai/message-parts.ts";
import {
  mergeReplayMessages,
  normalizeIncomingReplayMessages,
} from "./history-replay.ts";
import { sanitizeOutboundModelMessages } from "./message-normalization.ts";

// The same conversion the chat route applies before calling the model.
async function toProviderMessages(messages: unknown[]) {
  return sanitizeOutboundModelMessages(
    await convertToModelMessages(
      normalizeIncomingMessagesForModel(messages) as Parameters<
        typeof convertToModelMessages
      >[0]
    )
  );
}

type ContentPart = { type: string; toolCallId?: string; output?: unknown };

function contentParts(message: ModelMessage): ContentPart[] {
  return Array.isArray(message.content) ? (message.content as ContentPart[]) : [];
}

// Mirrors the AI SDK check that throws MissingToolResultsError: every tool
// call must have its result before the next user message and by the end.
function assertEveryToolCallAnswered(messages: ModelMessage[]) {
  const calls: string[] = [];
  const open = new Set<string>();

  for (const message of messages) {
    if (message.role === "user" || message.role === "system") {
      assert.deepEqual([...open], [], "tool call left without a result");
    }

    for (const part of contentParts(message)) {
      if (part.type === "tool-call" && part.toolCallId) {
        calls.push(part.toolCallId);
        open.add(part.toolCallId);
      }
      if (part.type === "tool-result" && part.toolCallId) {
        open.delete(part.toolCallId);
      }
    }
  }

  assert.deepEqual([...open], [], "tool call left without a result");
  assert.equal(new Set(calls).size, calls.length, "tool call replayed twice");
}

function findToolResult(messages: ModelMessage[], toolCallId: string) {
  for (const message of messages) {
    for (const part of contentParts(message)) {
      if (part.type === "tool-result" && part.toolCallId === toolCallId) {
        return part.output;
      }
    }
  }

  return undefined;
}

function storedQuestion(toolCallId: string, prompt: string) {
  return {
    type: "dynamic-tool",
    toolCallId,
    toolName: "askUser",
    input: { prompt },
    state: "input-available",
  };
}

function answeredQuestion(toolCallId: string, prompt: string, output: unknown) {
  return {
    type: "tool-askUser",
    toolCallId,
    state: "output-available",
    input: { prompt },
    output,
  };
}

test("mergeReplayMessages restores older Firestore turns when incoming messages are partial", () => {
  const merged = mergeReplayMessages({
    persistedMessages: [
      {
        id: "user-1",
        role: "user",
        content: "Remember my store sells notebooks.",
        parts: [{ type: "text", text: "Remember my store sells notebooks." }],
      },
      {
        id: "assistant-1",
        role: "assistant",
        content: "Noted.",
        parts: [{ type: "text", text: "Noted." }],
      },
    ],
    incomingMessages: [
      {
        id: "user-2",
        role: "user",
        parts: [{ type: "text", text: "What did I say my store sells?" }],
      },
    ],
  });

  assert.deepEqual(
    merged.map((message) => message.id),
    ["user-1", "assistant-1", "user-2"]
  );
});

test("mergeReplayMessages prefers incoming live tool output over persisted input-only tool state", () => {
  const merged = mergeReplayMessages({
    persistedMessages: [
      {
        id: "assistant-browser",
        role: "assistant",
        content: null,
        parts: [
          {
            type: "dynamic-tool",
            toolCallId: "browser-1",
            toolName: "requestBrowserConnection",
            input: { task: "signup for Shopify" },
            state: "input-available",
          },
        ],
      },
    ],
    incomingMessages: [
      {
        id: "assistant-browser",
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolCallId: "browser-1",
            toolName: "requestBrowserConnection",
            output: { status: "connected", method: "extension-relay" },
            state: "output-available",
          },
        ],
      },
    ],
  });

  const parts = merged[0].parts as Array<Record<string, unknown>>;
  assert.deepEqual(parts[0].input, {
    task: "signup for Shopify",
    preferredMethod: "cdp-direct",
    allowedMethods: ["cdp-direct", "extension-relay"],
    requireFunctionalControl: true,
  });
  assert.deepEqual(parts[0].output, {
    status: "connected",
    method: "extension-relay",
  });
});

test("mergeReplayMessages does not duplicate a just-persisted current user message", () => {
  const merged = mergeReplayMessages({
    persistedMessages: [
      {
        id: "generated-doc-id",
        role: "user",
        content: "continue",
        parts: [{ type: "text", text: "continue" }],
      },
    ],
    incomingMessages: [
      {
        role: "user",
        parts: [{ type: "text", text: "continue" }],
      },
    ],
  });

  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, undefined);
});

test("mergeReplayMessages drops empty assistant placeholders", () => {
  const merged = mergeReplayMessages({
    persistedMessages: [
      {
        id: "assistant-empty",
        role: "assistant",
        content: null,
        parts: [],
      },
    ],
    incomingMessages: [],
  });

  assert.deepEqual(merged, []);
});

test("normalizeIncomingReplayMessages sanitizes fresh askUser output", () => {
  const messages = normalizeIncomingReplayMessages([
    {
      id: "assistant-ask",
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolCallId: "ask-1",
          toolName: "askUser",
          input: {
            purpose: "signup_account_identifier",
            prompt: " Which email\nshould I use? ",
            requestedAction: " Sign up\nfor Shopify ",
          },
          state: "output-available",
          output: {
            status: "answered",
            answer: " Use\nexample.com ",
            respondedAt: "not a date",
          },
        },
      ],
    },
  ]);

  const parts = messages[0].parts as Array<Record<string, unknown>>;
  assert.deepEqual(parts[0].input, {
    kind: "clarification",
    purpose: "signup_account_identifier",
    prompt: "Which email should I use?",
    allowSkip: true,
    sensitive: false,
    requestedAction: "Sign up for Shopify",
  });
  assert.deepEqual(parts[0].output, {
    status: "answered",
    answer: "Use example.com",
  });
  assert.equal("result" in parts[0], false);
});

test("normalizeIncomingReplayMessages falls back for invalid fresh askUser output", () => {
  const messages = normalizeIncomingReplayMessages([
    {
      id: "assistant-ask",
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolCallId: "ask-1",
          toolName: "askUser",
          input: { prompt: "Which service should I use?" },
          state: "output-available",
          result: {
            status: "done",
            answer: "Use example.com",
          },
        },
      ],
    },
  ]);

  const parts = messages[0].parts as Array<Record<string, unknown>>;
  assert.deepEqual(parts[0].output, { status: "skipped" });
  assert.equal("result" in parts[0], false);
});

test("normalizeIncomingReplayMessages falls back to legacy askUser prompt fields", () => {
  const messages = normalizeIncomingReplayMessages([
    {
      id: "assistant-ask",
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolCallId: "ask-1",
          toolName: "askUser",
          input: {
            question: " Which service\nshould I use? ",
          },
          state: "input-available",
        },
      ],
    },
  ]);

  const parts = messages[0].parts as Array<Record<string, unknown>>;
  assert.deepEqual(parts[0].input, {
    prompt: "Which service should I use?",
  });
});

test("normalizeIncomingReplayMessages sanitizes fresh browser connection output", () => {
  const messages = normalizeIncomingReplayMessages([
    {
      id: "assistant-browser",
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolCallId: "browser-1",
          toolName: "requestBrowserConnection",
          input: {
            task: " Open Shopify\nsignup ",
            reason: " Need browser\tcontrol. ",
          },
          state: "output-available",
          output: {
            status: "connected",
            method: "extension-relay",
            message: " Connected\n ",
            connectedBrowser: {
              name: " Chrome\nCanary ",
              version: " 126.0 ",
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
      ],
    },
  ]);

  const parts = messages[0].parts as Array<Record<string, unknown>>;
  assert.deepEqual(parts[0].input, {
    task: "Open Shopify signup",
    reason: "Need browser control.",
    preferredMethod: "cdp-direct",
    allowedMethods: ["cdp-direct", "extension-relay"],
    requireFunctionalControl: true,
  });
  assert.deepEqual(parts[0].output, {
    status: "connected",
    method: "extension-relay",
    message: "Connected",
    connectedBrowser: {
      name: "Chrome Canary",
      version: "126.0",
    },
    connectionMetadata: {
      port: 9222,
      extensionId: "rearvy-extension",
    },
  });
});

test("normalizeIncomingReplayMessages falls back for invalid fresh browser connection output", () => {
  const messages = normalizeIncomingReplayMessages([
    {
      id: "assistant-browser",
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolCallId: "browser-1",
          toolName: "requestBrowserConnection",
          input: { task: "Open Shopify signup" },
          state: "output-available",
          result: {
            status: "done",
            method: "extension-relay",
          },
        },
      ],
    },
  ]);

  const parts = messages[0].parts as Array<Record<string, unknown>>;
  assert.deepEqual(parts[0].output, {
    status: "failed",
    message: "Browser connection returned an invalid response.",
  });
  assert.equal("result" in parts[0], false);
});

test("an answered question reaches the model when the turn resumes", async () => {
  const merged = mergeReplayMessages({
    persistedMessages: [
      { id: "u1", role: "user", content: "Set up my cron", parts: [{ type: "text", text: "Set up my cron" }] },
      {
        id: "doc-a",
        role: "assistant",
        content: "Hobby runs crons daily.",
        parts: [
          { type: "text", text: "Hobby runs crons daily." },
          storedQuestion("q1", "Daily or hourly?"),
        ],
      },
    ],
    incomingMessages: [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Set up my cron" }] },
      {
        id: "client-m",
        role: "assistant",
        parts: [
          { type: "step-start" },
          { type: "text", text: "Hobby runs crons daily." },
          answeredQuestion("q1", "Daily or hourly?", {
            status: "answered",
            choice: "daily",
            answer: "Change to daily for Hobby",
          }),
        ],
      },
    ],
  });

  const modelMessages = await toProviderMessages(merged);

  assert.equal(modelMessages.at(-1)?.role, "tool");
  assert.deepEqual(findToolResult(modelMessages, "q1"), {
    type: "json",
    value: {
      status: "answered",
      answer: "Change to daily for Hobby",
      choice: "daily",
    },
  });
  assertEveryToolCallAnswered(modelMessages);
});

test("two questions answered in one turn replay once each", async () => {
  const merged = mergeReplayMessages({
    persistedMessages: [
      { id: "u1", role: "user", content: "Set up my cron", parts: [{ type: "text", text: "Set up my cron" }] },
      {
        id: "doc-a",
        role: "assistant",
        content: "Checking the plan.",
        parts: [
          { type: "text", text: "Checking the plan." },
          {
            ...storedQuestion("q1", "Which project?"),
            state: "output-available",
            output: { status: "answered", answer: "rearvy" },
          },
        ],
      },
      {
        id: "doc-b",
        role: "assistant",
        content: "Hobby runs crons daily.",
        parts: [
          { type: "text", text: "Hobby runs crons daily." },
          storedQuestion("q2", "Daily or hourly?"),
        ],
      },
    ],
    incomingMessages: [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Set up my cron" }] },
      {
        id: "client-m",
        role: "assistant",
        parts: [
          { type: "step-start" },
          { type: "text", text: "Checking the plan." },
          answeredQuestion("q1", "Which project?", { status: "answered", answer: "rearvy" }),
          { type: "step-start" },
          { type: "text", text: "Hobby runs crons daily." },
          answeredQuestion("q2", "Daily or hourly?", { status: "answered", choice: "daily" }),
        ],
      },
    ],
  });

  assert.deepEqual(
    merged.map((message) => message.id),
    ["u1", "client-m"]
  );

  const modelMessages = await toProviderMessages(merged);

  assertEveryToolCallAnswered(modelMessages);
  assert.deepEqual(findToolResult(modelMessages, "q2"), {
    type: "json",
    value: { status: "answered", choice: "daily" },
  });
});

test("a new message typed instead of answering does not break the next model call", async () => {
  const merged = mergeReplayMessages({
    persistedMessages: [
      { id: "u1", role: "user", content: "Set up my cron", parts: [{ type: "text", text: "Set up my cron" }] },
      {
        id: "doc-a",
        role: "assistant",
        content: "Hobby runs crons daily.",
        parts: [
          { type: "text", text: "Hobby runs crons daily." },
          storedQuestion("q1", "Daily or hourly?"),
        ],
      },
      { id: "u2", role: "user", content: "Show revenue instead", parts: [{ type: "text", text: "Show revenue instead" }] },
    ],
    incomingMessages: [
      { id: "u2", role: "user", parts: [{ type: "text", text: "Show revenue instead" }] },
    ],
  });

  const modelMessages = await toProviderMessages(merged);

  assertEveryToolCallAnswered(modelMessages);
  assert.deepEqual(
    modelMessages.map((message) => message.role),
    ["user", "assistant", "user"]
  );
});

test("a reloaded chat with a saved answer keeps working on the next message", async () => {
  const merged = mergeReplayMessages({
    persistedMessages: [
      { id: "u1", role: "user", content: "Set up my cron", parts: [{ type: "text", text: "Set up my cron" }] },
      {
        id: "doc-a",
        role: "assistant",
        content: "Hobby runs crons daily.",
        parts: [
          { type: "text", text: "Hobby runs crons daily." },
          {
            ...storedQuestion("q1", "Daily or hourly?"),
            state: "output-available",
            output: { status: "answered", choice: "daily", answer: "Change to daily" },
          },
        ],
      },
      { id: "doc-b", role: "assistant", content: "Switched it to daily.", parts: [{ type: "text", text: "Switched it to daily." }] },
      { id: "u2", role: "user", content: "Thanks, deploy it", parts: [{ type: "text", text: "Thanks, deploy it" }] },
    ],
    incomingMessages: [
      { id: "u2", role: "user", parts: [{ type: "text", text: "Thanks, deploy it" }] },
    ],
  });

  const modelMessages = await toProviderMessages(merged);

  assertEveryToolCallAnswered(modelMessages);
  assert.deepEqual(
    modelMessages.map((message) => message.role),
    ["user", "assistant", "tool", "assistant", "user"]
  );
});
