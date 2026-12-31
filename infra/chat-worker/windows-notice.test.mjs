import test from "node:test";
import assert from "node:assert/strict";
import worker from "./index.ts";
import { windowsNoticeEvents, removeWindowsNotice } from "./windows-notice.ts";

// Captured from a Windows Electron renderer using the 0.1.58 package identity.
const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) rearvy-desktop/0.1.58 Chrome/146.0.7680.216 Electron/41.10.7 Safari/537.36";
const url = "https://example.test/api/chat";
const desktop = {"user-agent": ua, "x-rearvy-desktop": "1", origin:"http://127.0.0.1:3010"};
const body = {desktopPlatform: "win32"};
const events = (headers = {}, payload = body) =>
  windowsNoticeEvents(new Request(url, {headers:{...desktop,...headers}}), payload, new Headers());

test("only legacy Windows Electron versions match, including the exact cutoff", () => {
  for (const version of ["0.0.9","0.0.99","0.1.0","0.1.9","0.1.53","0.1.57","0.1.58"]) {
    assert.equal(events({"user-agent":ua.replace("0.1.58",version)}).length,3,version);
  }
  for (const version of ["0.1.59","0.1.60","0.1.100","0.2.0","1.0.0","0.1.058","0.1.58-beta","0.1.58.2","0.1",""]) {
    assert.deepEqual(events({"user-agent":ua.replace("0.1.58",version)}),[],version);
  }
  for (const other of ["",ua.replace("Windows NT 10.0","Macintosh"),ua.replace("Windows NT 10.0","X11; Linux"),
    ua.replace("Windows NT 10.0","Linux; Android 14"),ua.replace(" Electron/41.10.7",""),
    ua.replace("rearvy-desktop","other-app"),ua+" rearvy-desktop/0.1.59"]) {
    assert.deepEqual(events({"user-agent":other}),[]);
  }
  for (const desktopPlatform of ["web","darwin","linux","android","",null,undefined])
    assert.deepEqual(events({}, {desktopPlatform}),[]);
  for (const surface of ["maria","maria-chat","maria-mobile","worker","phone"])
    assert.deepEqual(events({}, {...body,surface}),[]);
  assert.deepEqual(events({"x-rearvy-desktop":""}),[]);
  assert.deepEqual(events({origin:"https://www.rearvy.com"}),[]);
});

test("the notice is a separate part, suppressed locally and removed on replay", () => {
  const h=new Headers();
  const parts=windowsNoticeEvents(new Request(url,{headers:desktop}),body,h);
  const cookie=h.get("set-cookie");
  assert.match(cookie,/Max-Age=604800; HttpOnly; SameSite=Strict/);
  assert.deepEqual(events({cookie:"other=1; "+cookie.split(";")[0]}),[]);
  const note={type:"text",text:parts[1].delta};
  const answer={type:"text",text:"answer"};
  const messages=[{role:"assistant",parts:[note,answer]},{role:"user",parts:[note,answer]}];
  assert.equal(removeWindowsNotice({messages}),true);
  assert.deepEqual(messages[0].parts,[answer]);
  assert.deepEqual(messages[1].parts,[note,answer]);
});

test("authenticated chat saves just the answer and only eligible streams get the extra link", async t=>{
  const {generateKeyPairSync,sign}=await import("node:crypto");
  const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048});
  const jwk={...publicKey.export({format:"jwk"}),kid:"notice-test",alg:"RS256",use:"sig"};
  const now=Math.floor(Date.now()/1000);
  const encode=value=>Buffer.from(JSON.stringify(value)).toString("base64url");
  const data=encode({alg:"RS256",kid:jwk.kid})+"."+encode({sub:"notice-user",aud:"demo-rearvy-dev",
    iss:"https://securetoken.google.com/demo-rearvy-dev",iat:now,exp:now+600,auth_time:now});
  const token=data+"."+sign("sha256",Buffer.from(data),privateKey).toString("base64url");
  const writes=[];
  t.mock.method(globalThis,"fetch",async (endpoint,init)=>{
    if(String(endpoint).includes("/jwk/"))return Response.json({keys:[jwk]});
    assert.ok(String(endpoint).endsWith("/documents:commit"),String(endpoint));
    writes.push(JSON.parse(init.body).writes[1].update.fields.answer.stringValue);
    return Response.json({});
  });
  const limit={limit:async()=>({success:true})};
  const env={USER_LIMIT:limit,IP_LIMIT:limit,SESSION_LIMIT:limit};
  const send=(headers={},extra={})=>{
    const json=JSON.stringify({...body,messages:[{role:"user",content:"Split SGD 432 among 8 people"}],...extra});
    return worker.fetch(new Request(url,{method:"POST",headers:{...desktop,Authorization:"Bearer "+token,
      "Content-Length":String(Buffer.byteLength(json)),...headers},body:json}),env);
  };
  const denied=await send({Authorization:""});
  assert.equal(denied.status,401);
  assert.equal(denied.headers.get("set-cookie"),null);
  const first=await send();
  const text=await first.text();
  assert.equal(first.status,200,text);
  assert.match(text,/https:\/\/www\.rearvy\.com\/downloads\/RearvyUserSetup-x64\.exe/);
  assert.match(text,/54\.00/);
  const cookie=first.headers.get("set-cookie").split(";")[0];
  for(const response of [await send({cookie}),await send({"user-agent":ua.replace("0.1.58","0.1.59")}),
    await send({}, {desktopPlatform:"darwin"}),await send({"x-rearvy-desktop":"","user-agent":"Mozilla/5.0"})]){
    assert.equal(response.status,200);
    assert.equal(response.headers.get("set-cookie"),null);
    assert.doesNotMatch(await response.text(),/RearvyUserSetup/);
  }
  assert.equal(writes.length,5);
  assert.ok(writes.every(answer=>answer===writes[0] && !answer.includes("RearvyUserSetup")));
});
