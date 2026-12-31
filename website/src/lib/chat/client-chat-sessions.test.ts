import assert from "node:assert/strict";
import test from "node:test";
import { chatCompletionSound } from "../audio/chat-completion-sound";

import {
  getChatActivityStatus,
  setChatActivityStatus,
  subscribeToChatActivityStatus,
} from "./chat-activity-status";
import {
  getChatSessionKey,
  answerDeviceQuestion,
  getOrCreateChatClientSession,
  promoteChatClientSession,
  shouldContinueChatAutomatically,
  updateChatClientSessionRequest,
} from "./client-chat-sessions";

const headers = async () => ({});

test("local answers stay in the original session and skip later network context", async t => {
  const { session } = createSession("local-facts", "facts");
  await answerDeviceQuestion(session.chat, "Battery level", async () => "54 percent");
  assert.equal(session.chat.messages.length, 2);
  assert.equal(session.chat.messages[1].metadata?.localDevice, true);
  let payload = "";
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    payload = String(init.body);
    return new Response(null, { status: 503 });
  });
  await session.chat.sendMessage({ text: "next question" });
  assert.match(payload, /next question/);
  assert.doesNotMatch(payload, /Battery level|54 percent/);
});

function createSession(chatId: string | null, suffix: string) {
  const key = getChatSessionKey({ chatId: chatId ?? `new-${suffix}`, projectId: null });
  const params = {
    key,
    chatId,
    projectId: null,
    aiModel: "auto" as never,
    getHeaders: headers,
  };
  return { key, params, session: getOrCreateChatClientSession(params) };
}

/** Drives the chat through the run states the real transport produces. */
function setChatStatus(session: ReturnType<typeof createSession>["session"], status: string) {
  (session.chat as unknown as { setStatus: (input: { status: string }) => void }).setStatus({
    status,
  });
}

test("looking up an existing session during render never notifies the sidebar", () => {
  const chatId = "render-safe-1";
  const { params, session } = createSession(chatId, "a");
  setChatStatus(session, "streaming");
  setChatStatus(session, "ready");
  updateChatClientSessionRequest(params.key, { ...params });
  assert.equal(getChatActivityStatus(chatId), "finished");

  // The reader opens the chat and the sidebar clears the finished dot.
  setChatActivityStatus(chatId, null);
  let notifications = 0;
  const unsubscribe = subscribeToChatActivityStatus(chatId, () => {
    notifications += 1;
  });

  // ChatContainer re-runs its useMemo during render (for example when the auth
  // headers change) and looks the session up again.
  getOrCreateChatClientSession({ ...params, getHeaders: async () => ({}) });

  unsubscribe();
  assert.equal(notifications, 0, "no sidebar row may be notified from inside a render");
  assert.equal(getChatActivityStatus(chatId), null, "a cleared status stays cleared");
});

test("a status the reader already saw is not published again by later request updates", () => {
  const chatId = "no-resurrect-2";
  const { params, session } = createSession(chatId, "b");
  setChatStatus(session, "streaming");
  setChatStatus(session, "ready");
  assert.equal(getChatActivityStatus(chatId), "finished");

  setChatActivityStatus(chatId, null);
  updateChatClientSessionRequest(params.key, { ...params });
  updateChatClientSessionRequest(params.key, { ...params });

  assert.equal(getChatActivityStatus(chatId), null);
});

test("a new run after a cleared one publishes again", () => {
  const chatId = "next-run-3";
  const { params, session } = createSession(chatId, "c");
  setChatStatus(session, "streaming");
  setChatStatus(session, "ready");
  setChatActivityStatus(chatId, null);

  setChatStatus(session, "streaming");
  assert.equal(getChatActivityStatus(chatId), "working");
  setChatStatus(session, "ready");
  assert.equal(getChatActivityStatus(chatId), "finished");
  updateChatClientSessionRequest(params.key, { ...params });
  assert.equal(getChatActivityStatus(chatId), "finished");
});

test("a run that started before the chat had an id is published once the id is assigned", () => {
  const { session } = createSession(null, "d");
  setChatStatus(session, "streaming");
  setChatStatus(session, "ready");
  const fromKey = getChatSessionKey({ chatId: "new-d", projectId: null });
  const chatId = "assigned-4";
  assert.equal(getChatActivityStatus(chatId), null, "nothing to publish without an id");

  const promoted = promoteChatClientSession({
    fromKey,
    toKey: getChatSessionKey({ chatId, projectId: null }),
    chatId,
    aiModel: "auto" as never,
    getHeaders: headers,
  });

  assert.ok(promoted);
  assert.equal(getChatActivityStatus(chatId), "finished");
});

function answerStream(ending: "stop" | "error" | "missing" = "stop") {
  const chunks: unknown[] = [
    { type: "start", messageId: "sound-answer" },
    { type: "start-step" },
    { type: "text-start", id: "text" },
    { type: "text-delta", id: "text", delta: "The answer is ready." },
    { type: "text-end", id: "text" },
    { type: "finish-step" },
  ];
  if (ending === "stop") chunks.push({ type: "finish", finishReason: "stop" });
  if (ending === "error") chunks.push({ type: "error", errorText: "Provider failed" });
  return new Response(chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join(""), {
    headers: { "Content-Type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
  });
}

test("real SDK stream completion plays once through promotion, then again for regeneration", async t => {
  const play = t.mock.method(chatCompletionSound, "play", () => {});
  const { key, params, session } = createSession(null, "sound-promotion");
  t.mock.method(globalThis, "fetch", async () => {
    promoteChatClientSession({
      fromKey: key, toKey: "chat:sound-promoted", chatId: "sound-promoted",
      aiModel: params.aiModel, getHeaders: headers,
    });
    return answerStream();
  });
  await session.chat.sendMessage({ text: "Say hello" });
  assert.equal(session.chat.status, "ready");
  assert.equal(play.mock.callCount(), 1);
  getOrCreateChatClientSession({ ...params, key: "chat:sound-promoted", chatId: "sound-promoted" });
  assert.equal(play.mock.callCount(), 1, "remounting or reading history must stay silent");
  await session.chat.regenerate();
  assert.equal(play.mock.callCount(), 2, "regeneration finishes a new answer even with the same ID");
});

test("provider errors and streams without a finish marker never play completion", async t => {
  const play = t.mock.method(chatCompletionSound, "play", () => {});
  for (const ending of ["error", "missing"] as const) {
    const { session } = createSession(`sound-${ending}`, ending);
    t.mock.method(globalThis, "fetch", async () => answerStream(ending));
    await session.chat.sendMessage({ text: "Say hello" });
    assert.equal(play.mock.callCount(), 0);
  }
});

test("automatic client tool continuation only chimes after the final answer", async t => {
  const play = t.mock.method(chatCompletionSound, "play", () => {});
  const { session } = createSession("sound-continuation", "continuation");
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    requests++;
    assert.equal(play.mock.callCount(), 0, "the intermediate response must stay silent");
    if (requests > 1) return answerStream();
    const chunks = [
      { type: "start", messageId: "tool-answer" },
      { type: "start-step" },
      { type: "text-start", id: "text" },
      { type: "text-delta", id: "text", delta: "Continuing your request." },
      { type: "text-end", id: "text" },
      { type: "tool-input-available", toolCallId: "question", toolName: "askUser", input: {} },
      { type: "tool-output-available", toolCallId: "question", output: { status: "answered", answer: "Yes" } },
      { type: "finish-step" },
      { type: "finish", finishReason: "stop" },
    ];
    return new Response(chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join(""), {
      headers: { "Content-Type": "text/event-stream" },
    });
  });
  await session.chat.sendMessage({ text: "Continue after the question" });
  assert.equal(requests, 2);
  assert.equal(play.mock.callCount(), 1);
});

test("stopping a partially streamed answer never plays completion", async t => {
  const play = t.mock.method(chatCompletionSound, "play", () => {});
  const { session } = createSession("sound-stopped", "stopped");
  let started!: () => void;
  const streaming = new Promise<void>(resolve => { started = resolve; });
  const unsubscribe = session.chat["~registerStatusCallback"](() => {
    if (session.chat.status === "streaming") started();
  });
  t.mock.method(globalThis, "fetch", async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(
        'data: {"type":"start","messageId":"partial"}\n\n' +
        'data: {"type":"text-start","id":"text"}\n\n' +
        'data: {"type":"text-delta","id":"text","delta":"Partial"}\n\n'
      ));
    },
  }), { headers: { "Content-Type": "text/event-stream" } }));
  const request = session.chat.sendMessage({ text: "Start an answer" });
  await streaming;
  await session.chat.stop();
  await request;
  unsubscribe();
  assert.equal(play.mock.callCount(), 0);
});

test("a look-at-screen reply is never re-sent automatically, which would call the tool again forever", () => {
  const lookStep = {
    id: "a1",
    role: "assistant",
    parts: [
      { type: "step-start" },
      { type: "tool-lookAtScreen", toolCallId: "t1", state: "output-available", input: {}, output: { type: "screen-request", message: "attached" } },
    ],
  } as never;
  assert.equal(shouldContinueChatAutomatically([lookStep]), false);
});
