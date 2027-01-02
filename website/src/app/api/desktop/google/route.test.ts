import assert from "node:assert/strict";
import test from "node:test";
import { GET, POST } from "./route";

function request(host: string, body: object, origin = "http://" + host) {
  return POST(new Request("http://" + host + "/api/desktop/google", {
    method: "POST", headers: {host, origin, "Content-Type": "application/json"},
    body: JSON.stringify(body),
  }));
}
const renderer = "127.0.0.1:3010";
const browser = "localhost:3010";

test("localhost:3000 desktop handoff is bound to that host and consumed once", async () => {
  const host = "localhost:3000";
  const {key, browser: challenge} = await (await request(host, {action:"begin"})).json();
  const complete = {action:"complete", browser:challenge, token:"x".repeat(300)};
  const poll = {action:"poll",key};
  assert.equal((await request(browser,complete)).status,404);
  assert.equal((await request(host,complete)).status,200);
  assert.equal((await request("127.0.0.1:3000",poll)).status,404);
  assert.equal((await (await request(host,poll)).json()).token,complete.token);
  assert.equal((await request(host,poll)).status,404);
});

test("desktop Google sign-in uses localhost:3000 with a separate renderer origin", async () => {
  const app = "127.0.0.1:3000";
  const web = "localhost:3000";
  const {key, browser: challenge} = await (await request(app, {action:"begin"})).json();
  const complete = {action:"complete", browser:challenge, token:"x".repeat(300)};
  assert.equal((await request(web,complete,"http://" + app)).status,403);
  assert.equal((await request("localhost:3002",complete)).status,403);
  assert.equal((await request(web,complete)).status,200);
  assert.equal((await (await request(app,{action:"poll",key})).json()).token,complete.token);
  assert.equal((await request(app,{action:"poll",key})).status,404);
});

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

test("integration returns are bound to the initiating desktop and isolated from account sign-in", async () => {
  const {key,browser: challenge} = await (await request(renderer,{action:"begin",purpose:"integration"})).json();
  const reply = {action:"complete",browser:challenge,token:"z".repeat(43),purpose:"integration"};
  assert.equal((await request(browser,{...reply,purpose:"login",token:"x".repeat(300)})).status,404);
  assert.equal((await request(browser,{...reply,browser:key})).status,404);
  assert.equal((await request(browser,reply)).status,200);
  assert.equal((await request(browser,reply)).status,404);
  assert.equal((await (await request(renderer,{action:"poll",key})).json()).token,reply.token);
  assert.equal((await request(renderer,{action:"poll",key})).status,404);
  const page = await GET(new Request("http://"+browser,{headers:{host:browser}}));
  assert.equal(page.headers.get("cache-control"),"no-store");
  assert.doesNotMatch(await page.text(), /<input|confirmation code/i);
  assert.equal((await GET(new Request("https://example.com",{headers:{host:"example.com"}}))).status,403);
});
