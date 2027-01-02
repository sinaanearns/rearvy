import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {StaffingRelay,validHost} from "./staffing-relay.ts";
import {decode,frame,maxRequest} from "./staffing-frame.ts";

const request = () => new Request("https://relay/api/manpower", {
  method:"POST",headers:{"content-length":"2",authorization:"Bearer fixture"},body:"{}",
});
test("only the designated non-browser websocket host can connect",async()=>{
  const token = "1".repeat(64);
  const fingerprint = createHash("sha256").update(token).digest("hex");
  const headers = {upgrade:"websocket",authorization:"Bearer "+token};
  const connect = (extra={},hash=fingerprint) => validHost(new Request("https://relay",{headers:{...headers,...extra}}),hash);
  assert.equal(await connect(),true);
  assert.equal(await connect({origin:"https://example.com"}),false);
  assert.equal(await connect({upgrade:"http"}),false);
  assert.equal(await connect({},"2".repeat(64)),false);
  assert.equal(await connect({authorization:""}),false);
});
test("relay correlates binary replies, ignores other sockets and closes pending requests",async()=>{
  const sent=[];
  const socket={readyState:1,send:data=>sent.push(decode(data,maxRequest))};
  const relay=new StaffingRelay({getWebSockets:()=>[socket]});
  const jobs=[relay.fetch(request()),relay.fetch(request()),relay.fetch(request())];
  assert.equal((await relay.fetch(request())).status,429);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(sent.length,3);
  const reply=(i)=>frame({id:sent[i].header.id,status:200,type:"application/pdf"},new Uint8Array([i,255]).buffer);
  relay.webSocketMessage({},reply(0));
  relay.webSocketMessage(socket,reply(1));
  relay.webSocketClose(socket);
  const results=await Promise.all(jobs);
  assert.deepEqual(results.map(r=>r.status),[503,200,503]);
  assert.deepEqual([...new Uint8Array(await results[1].arrayBuffer())],[1,255]);
  assert.equal(sent.length,3);
});
test("missing hosts and oversized frames fail closed",async()=>{
  const relay=new StaffingRelay({getWebSockets:()=>[]});
  assert.equal((await relay.fetch(request())).status,503);
  assert.throws(()=>decode(new ArrayBuffer(2),maxRequest));
  assert.throws(()=>decode(frame({},new ArrayBuffer(4)),3));
});
