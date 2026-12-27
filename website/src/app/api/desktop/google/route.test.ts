import assert from "node:assert/strict";
import test from "node:test";
import { POST } from "./route";

function request(host: string, body: object, origin = "http://" + host) {
  return POST(new Request("http://" + host + "/api/desktop/google", {
    method: "POST", headers: {host, origin, "Content-Type": "application/json"},
    body: JSON.stringify(body),
  }));
}
const renderer = "127.0.0.1:3010";
const browser = "localhost:3010";

test("Google sign-in needs both halves of the handoff and the token can be read once", async () => {
  const {key, browser: challenge} = await (await request(renderer, {action:"begin"})).json();
  assert.notEqual(key,challenge);
  const poll = {action:"poll",key};
  const complete = {action:"complete", browser: challenge, token:"a".repeat(300)};
  assert.equal((await request(browser,poll)).status,404);
  assert.equal((await request(renderer,complete)).status,404);
  assert.equal((await request(browser,{...complete,browser:key})).status,404);
  assert.equal((await (await request(renderer,poll)).json()).token,null);
  assert.equal((await request(browser,complete)).status,200);
  assert.equal((await request(browser,complete)).status,404);
  assert.equal((await (await request(renderer,poll)).json()).token,complete.token);
  assert.equal((await request(renderer,poll)).status,404);
});

test("browser requests from other origins and non-loopback hosts are denied", async () => {
  assert.equal((await request(renderer,{action:"begin"},"https://untrusted.example")).status,403);
  assert.equal((await request("www.rearvy.com",{action:"begin"})).status,403);
});
