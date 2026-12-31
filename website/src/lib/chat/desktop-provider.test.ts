import assert from "node:assert/strict";
import test from "node:test";
import { desktopProvider, textTurns } from "./desktop-provider";
import { getOrCreateChatClientSession } from "./client-chat-sessions";

test("only desktop selections use the local provider route", () => {
  assert.equal(desktopProvider("desktop:chatgpt"), "chatgpt");
  assert.equal(desktopProvider("desktop:claude"), "claude");
  assert.equal(desktopProvider("claude-linked"), null);
  assert.equal(desktopProvider("auto"), null);
});

test("only conversational text reaches a connected provider", () => {
  assert.deepEqual(textTurns([
    { id:"a", role:"system", parts:[{type:"text",text:"private"}] },
    { id:"b", role:"user", parts:[{type:"text",text:"hello"}] },
    { id:"c", role:"assistant", parts:[{type:"reasoning",text:"hidden"},{type:"text",text:"hi"}] },
    { id:"d", role:"user", parts:[{type:"text",text:"again"}] },
  ]), [{role:"user",content:"hello"},{role:"assistant",content:"hi"},{role:"user",content:"again"}]);
  assert.throws(() => textTurns([{id:"e",role:"user",parts:[{type:"file",url:"file:///private",mediaType:"text/plain"}]}]), /text messages/);
});

test("missing desktop bridge never falls back to cloud chat", async t => {
  const network = t.mock.method(globalThis, "fetch", async () => new Response(null, {status:503}));
  const { chat } = getOrCreateChatClientSession({
    key:"desktop-provider-offline", chatId:null, projectId:null, aiModel:"desktop:chatgpt",
    getHeaders:async () => ({}),
  });
  await chat.sendMessage({text:"hello"});
  assert.equal(chat.status,"error");
  assert.equal(network.mock.calls.length,0);
});
