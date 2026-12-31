import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { adminAuth } from "@/lib/firebase/admin";
import { authHosts, serviceIds, slug } from "@/lib/integrations/chat-services";

test("all additional web connect handlers require auth and return branded OAuth destinations", async t => {
  t.mock.method(adminAuth,"verifyIdToken",async()=>({uid:"owner"}));
  const original = {...process.env};
  t.after(()=>{process.env=original;});
  for(const prefix of ["GOOGLE","GITHUB","MICROSOFT","LINKEDIN","NOTION","SLACK","STRIPE","RAZORPAY"]){
    process.env[prefix+"_CLIENT_ID"]="local-client";
    process.env[prefix+"_CLIENT_SECRET"]="local-secret";
    process.env[prefix+"_REDIRECT_URI"]="http://localhost:3000/api/integrations/"+prefix.toLowerCase()+"/callback";
  }
  Object.assign(process.env,{META_APP_ID:"client",META_APP_SECRET:"local-secret",SHOPIFY_API_KEY:"client",SHOPIFY_API_SECRET:"local-secret"});
  for(const id of serviceIds.filter(name=>!["gmail","google_calendar"].includes(name))){
    const {GET}=await import("./"+slug(id)+"/connect/route.ts");
    const path="http://localhost:3000/api/integrations/"+slug(id)+"/connect?shop=demo";
    assert.equal((await GET(new NextRequest(path))).status,401,id);
    const res=await GET(new NextRequest(path,{headers:{Authorization:"Bearer test",Accept:"application/json"}}));
    assert.equal(res.status,200,id);
    const url=new URL((await res.json()).url);
    assert.equal(url.hostname,id==="shopify"?"demo.myshopify.com":authHosts[id],id);
    assert.ok(url.searchParams.get("state") && url.searchParams.get("state")!=="owner",id);
    assert.ok(!url.href.includes("local-secret"),id);
  }
});
