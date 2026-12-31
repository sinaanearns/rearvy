const test = require("node:test");
const assert = require("node:assert/strict");
const { createProviders, parseReply } = require("../lib/chat-providers.cjs");
const messages = [{ role:"user", content:"hello --dangerous" }];
const account = { uid:"one", provider:"chatgpt" };

test("ChatGPT login, chat and logout isolate the Codex home and keep prompts on stdin", async () => {
  const sessions = new Set();
  const handle = createProviders("root", async (home,args,input) => {
    if (args[0] === "logout") return sessions.delete(home);
    if (args[0] === "login") {
      if (!args[1]) sessions.add(home);
      return sessions.has(home) ? "Logged in using ChatGPT" : "";
    }
    assert.ok(args.includes("--ignore-user-config") && args.includes("read-only"));
    assert.ok(!args.join(" ").includes("hello") && input.includes("hello"));
    return '{"type":"item.completed","item":{"type":"agent_message","text":"Hi"}}\n{"type":"turn.completed"}';
  });
  assert.equal(await handle({...account,action:"login"}),true);
  assert.equal(await handle({...account,action:"chat",messages}),"Hi");
  await assert.rejects(handle({...account,uid:"two",action:"chat",messages}),/Log in/);
  await handle({...account,action:"disconnect"});
  assert.equal(await handle({...account,action:"status"}),false);
});

test("Claude verifies access, uses Sonnet, and forgets the key on disconnect", async () => {
  const key = "sk-ant-" + "x".repeat(22);
  const handle = createProviders("root", undefined, async (credential,body) => {
    assert.equal(credential,key);
    if (!body) return {data:[{id:"claude-sonnet-test"}]};
    assert.equal(body.model,"claude-sonnet-test");
    assert.deepEqual(body.messages,messages);
    return {content:[{type:"text",text:"Hi"}]};
  });
  const user = {uid:"one",provider:"claude"};
  await assert.rejects(handle({...user,action:"login",key:"bad"}),/API key/);
  assert.equal(await handle({...user,action:"login",key}),true);
  assert.equal(await handle({...user,action:"chat",messages}),"Hi");
  await assert.rejects(handle({...user,uid:"other",action:"chat",messages}),/Connect/);
  await handle({...user,action:"disconnect"});
  await assert.rejects(handle({...user,action:"chat",messages}),/Connect/);
});

test("invalid provider, tool data and incomplete replies fail closed", async () => {
  const handle = createProviders("root");
  await assert.rejects(handle({...account,provider:"other",action:"login"}),/Invalid/);
  await assert.rejects(handle({...account,action:"chat",messages:[{role:"tool",content:"text"}]}),/text conversation/);
  assert.throws(() => parseReply('{"type":"turn.failed"}'),/complete/);
});
