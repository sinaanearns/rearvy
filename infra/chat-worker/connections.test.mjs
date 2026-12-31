import {test} from "node:test";
import assert from "node:assert/strict";
import {hostedIntegrations,Connections,calendarSlot,browserInstruction} from "./connections.ts";
import {randomBytes} from "node:crypto";
const base="https://rearvy-chat.sinaan030.workers.dev";
function setup(){
 const items=new Map();
 const storage={get:k=>items.get(k),put:(k,v)=>items.set(k,v),delete:k=>items.delete(k),list:({prefix})=>new Map([...items].filter(([k])=>k.startsWith(prefix))),setAlarm:()=>{}};
 const service=new Connections({storage,id:"a".repeat(64)},{GOOGLE_CLIENT_ID:"client",GOOGLE_CLIENT_SECRET:"fake",CONNECTION_KEY:randomBytes(32).toString("base64")});
 return {items,ask:(path,fields,headers={})=>service.fetch(new Request(base+path,fields?{headers,method:"POST",body:JSON.stringify(fields)}:{headers}))};
}
test("OAuth requires the originating account, correct state and single-use confirmation",async t=>{
 const {items,ask}=setup();
 const url=new URL((await (await ask("/api/integrations/gmail/connect")).json()).url);
 assert.equal(url.searchParams.get("code_challenge_method"),"S256");
 assert.equal((await ask("/api/integrations/google-analytics/callback",{state:"wrong",code:"wrong"})).status,400);
 const result=await ask("/api/integrations/google-analytics/callback",{state:url.searchParams.get("state"),code:"example"});
 const code=(await result.text()).match(/<code>(.*?)<\/code>/)[1];
 const args={provider:"gmail",code};
 assert.equal((await setup().ask("/api/integrations/google/confirm",args)).status,400);
 t.mock.method(globalThis,"fetch",async url=>{
 if(url.includes("oauth2.googleapis.com"))return Response.json({refresh_token:"secret-value",access_token:"test",scope:"https://www.googleapis.com/auth/gmail.readonly"});
 if(url.includes("userinfo"))return Response.json({email:"a@example.org",email_verified:true});
 if(url.includes("gmail.googleapis.com"))return Response.json({messages:[{id:"one"}]});
 throw Error("unexpected");
 });
 assert.ok((await ask("/api/integrations/google/confirm",args)).ok);
 assert.equal((await ask("/api/integrations/google/confirm",args)).status,400);
 assert.ok(!JSON.stringify([...items]).includes("secret-value"));
 const reply=await (await ask("/read",{question:"Check my Gmail"})).json();
 assert.match(reply.text,/1 messages/);
});
test("Dubai slot is exact and cloud commands do not interpolate executable text",()=>{
 assert.deepEqual(calendarSlot("6 January 2027, 14:00–14:30 Dubai time","UTC"),{timeMin:"2027-01-06T10:00:00.000Z",timeMax:"2027-01-06T10:30:00.000Z"});
 assert.throws(()=>browserInstruction("open https://127.0.0.1/"));
 assert.match(browserInstruction("Open https://example.com"),/page.goto/);
});

test("only hosted provider credentials enable reads, preserving other app status", () => {
 const active = {provider:"gmail",status:"active"};
 const legacy = [active,{provider:"google_calendar",status:"connected"},{provider:"slack",status:"connected"},{provider:"custom",status:"connected"}];
 assert.deepEqual(hostedIntegrations([active],legacy).map(item=>item.status),
   ["active","attention","attention","attention","connected"]);
 assert.equal(active.status,"active");
});

test("automatic return accepts only a bound loopback destination and never displays a code", async () => {
 const {ask,items}=setup();
 const start="/api/integrations/google-calendar/connect";
 const callback="/api/integrations/google-analytics/callback";
 const browser="a".repeat(64);
 assert.equal((await ask(start,null,{"X-Rearvy-Handoff":"4444:"+browser})).status,400);
 const link=await (await ask(start,null,{"X-Rearvy-Handoff":"3010:"+browser})).json();
 assert.equal(link.desktopReturn,true);
 assert.equal(link.confirmCode,undefined);
 const args={state:new URL(link.url).searchParams.get("state"),code:"test-google-code"};
 const result=await ask(callback,args);
 assert.equal(result.status,303);
 const location=new URL(result.headers.get("location"));
 assert.equal(location.origin+location.pathname,"http://localhost:3010/api/desktop/google");
 assert.equal(location.hash,"#"+browser+"."+items.get("pending").pin);
 assert.equal(await result.text(),"");
 assert.equal((await ask(callback,args)).status,400);
 items.get("pending").expires=Date.now()-1;
 assert.equal((await ask("/api/integrations/google/confirm",{provider:"google_calendar",code:items.get("pending").pin})).status,400);
});
