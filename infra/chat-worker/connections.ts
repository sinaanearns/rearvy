import { routeService, isGoogle, googleReturn as redirect, googleScope, partnerConfig, redeem, authorization, validShopReturn, type Config, type Grant } from "../../website/src/lib/integrations/chat-oauth.ts";
import { readPlatform } from "./platform-reads.ts";
import { normalizeShopifyDomain } from "../../website/src/lib/integrations/shopify/domain.ts";
import { services, recommendServices, type Service as Provider } from "../../website/src/lib/integrations/chat-services.ts";
type Env = Config & {
  GOOGLE_CLIENT_ID:string; GOOGLE_CLIENT_SECRET:string; FIRECRAWL_API_KEY:string; CONNECTION_KEY:string;
  AI:{run:(model:string,input:unknown)=>Promise<{response?:unknown}>};
};
type Store = {
  get<T>(key:string):Promise<T|undefined>; put(key:string,value:unknown):Promise<void>;
  delete(key:string):Promise<boolean>; list<T>(options:{prefix:string}):Promise<Map<string,T>>;
  setAlarm(time:number):Promise<void>;
};
type Account = {id:string; provider:Provider; email:string; encrypted:string};
type Pending = {shop?:string; handoff?:string; provider:Provider; expires:number; verifier:string; state:string; code?:string; pin?:string; attempts:number};
type Browser = {id:string; remote:string; task:string; liveViewUrl:string; expires:number; summary:string};
const encode = (bytes:Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
const utf8 = new TextEncoder();
const fail = (error:string,status=400) => Response.json({error},{status});
const json = (value:unknown) => Response.json(value);
const api = "https://api.firecrawl.dev/v2/interact";

// Workspace metadata alone cannot authorize a hosted provider read.
export function hostedIntegrations(authorized: unknown[], workspace: {provider?:string,status?:string}[]) {
  return [...authorized, ...workspace.map(item =>
    !!item.provider && Object.hasOwn(services,item.provider) &&
    (item.status === "active" || item.status === "connected")
      ? {...item, status:"attention"} : item
  )];
}

export class Connections {
  store:Store;
  env:Env;
  id:string;
  running=false;
  constructor(state:{storage:Store,id:{toString():string}}, env:Env) {
    this.store=state.storage;
    this.env=env;
    this.id=state.id.toString();
  }
  async crypt(value:string,name:string,decode=false) {
    const key=await crypto.subtle.importKey("raw",Uint8Array.from(atob(this.env.CONNECTION_KEY),c=>c.charCodeAt(0)),"AES-GCM",false,["encrypt","decrypt"]);
    const bytes=decode ? Uint8Array.from(atob(value),c=>c.charCodeAt(0)) : crypto.getRandomValues(new Uint8Array(12));
    const params={name:"AES-GCM",iv:bytes.slice(0,12),additionalData:utf8.encode(this.id+":"+name)};
    if(decode) return new TextDecoder().decode(await crypto.subtle.decrypt(params,key,bytes.slice(12)));
    return btoa(String.fromCharCode(...bytes,...new Uint8Array(await crypto.subtle.encrypt(params,key,utf8.encode(value)))));
  }
  async token(fields:Record<string,string>) {
    const res=await fetch("https://oauth2.googleapis.com/token",{method:"POST",body:new URLSearchParams({
      ...fields,client_id:this.env.GOOGLE_CLIENT_ID,client_secret:this.env.GOOGLE_CLIENT_SECRET,
    })});
    if(!res.ok) throw Error("Google authorization expired");
    return await res.json() as {access_token:string;refresh_token?:string;scope:string};
  }
  async oauth(path:string,data:Record<string,string>,handoff?:string) {
    if(path.endsWith("/connect")) {
      const provider=routeService(path,"connect");
      if(!provider) return fail("Unknown service.",404);
      const shop=provider==="shopify" ? normalizeShopifyDomain(data.shop || "") || undefined : undefined;
      if(provider==="shopify" && !shop) return fail("Enter a valid myshopify.com store.");
      const client=isGoogle(provider)?undefined:partnerConfig(provider,this.env,shop);
      if(isGoogle(provider) ? !this.env.GOOGLE_CLIENT_ID || !this.env.GOOGLE_CLIENT_SECRET : !client)
        return fail(services[provider]+" sign-in is not configured.",503);
      if(!handoff && provider!=="gmail" && provider!=="google_calendar")
        return fail("Start this connection in the Rearvy desktop app.",400);
      if (handoff && !/^(?:301[01]|web):[a-f0-9]{64}$/.test(handoff)) return fail("Invalid desktop session.");
      const state=this.id+"."+random(), verifier=random();
      const challenge=encode(new Uint8Array(await crypto.subtle.digest("SHA-256",utf8.encode(verifier))));
      const expires=Date.now()+600000;
      await this.store.put("pending",{state,verifier,provider,expires,attempts:0,handoff,shop});
      await this.schedule();
      const transfer=handoff?.startsWith("web:") ? {webReturn:true} : handoff ? {desktopReturn:true} : {confirmCode:true};
      if(!isGoogle(provider)) {
        if(!client) return fail("Provider not configured.",503);
        return json({url:authorization(provider,client,state,challenge),...transfer});
      }
      const query=new URLSearchParams({client_id:this.env.GOOGLE_CLIENT_ID,redirect_uri:redirect,
        scope:"openid email "+googleScope(provider),response_type:"code",access_type:"offline",prompt:"select_account consent",
        state,code_challenge:challenge,code_challenge_method:"S256"});
      return json({url:"https://accounts.google.com/o/oauth2/v2/auth?"+query,...transfer});
    }
    if(path.endsWith("/remove")) {
      if(!/^edge_[a-f0-9-]{36}$/.test(data.id)) return fail("Invalid account.");
      await this.store.delete("account:"+data.id);
      return json({ok:true});
    }
    const pending=await this.store.get<Pending>("pending");
    if(!pending || pending.expires<Date.now()) return fail("Start sign-in again in Rearvy.");
    if(path.endsWith("/callback")) {
      if(data.state!==pending.state || pending.code || !data.code || data.code.length>4096) return fail("Return to Rearvy and start sign-in again.");
      const callback=routeService(path,"callback");
      if(callback!==(isGoogle(pending.provider)?"google_analytics":pending.provider))
        return fail("Provider does not match the request.");
      if(pending.provider==="shopify" && (!pending.shop || !this.env.SHOPIFY_API_SECRET ||
        !await validShopReturn(data.query,pending.shop,this.env.SHOPIFY_API_SECRET))) return fail("Invalid Shopify return.");
      const pin=pending.handoff ? random() : random().slice(0,10);
      await this.store.put("pending",{...pending,pin,code:data.code});
      if (pending.handoff) {
        const [port, browser] = pending.handoff.split(":");
        return new Response(null,{status:303,headers:{
          Location:(port==="web" ? "https://www.rearvy.com/connection-return" :
            "http://localhost:"+port+"/api/desktop/google")+"#"+browser+"."+pin,
          "Referrer-Policy":"no-referrer","Cache-Control":"no-store"
        }});
      }
      return new Response('<!doctype html><meta name="referrer" content="no-referrer"><title>Rearvy</title><style>body{background:#101010;color:white;font:18px system-ui;text-align:center;margin:18vh auto;max-width:580px}code{font-size:32px;letter-spacing:3px}</style><h1>Finish connecting '+(pending.provider==="gmail"?"Gmail":"Google Calendar")+'</h1><p>Enter this code only in the Rearvy window that started this request. Do not share it with anyone.</p><code>'+pin+'</code>',{headers:{"Content-Type":"text/html;charset=utf-8","Cache-Control":"no-store","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'","Referrer-Policy":"no-referrer"}});
    }
    if(!pending.code || pending.provider!==data.provider || pending.pin!==data.code) {
      if(++pending.attempts>=5) await this.store.delete("pending");
      else await this.store.put("pending",pending);
      return fail("Invalid confirmation code.");
    }
    await this.store.delete("pending");
    if(!isGoogle(pending.provider)){
      const client=partnerConfig(pending.provider,this.env,pending.shop);
      if(!client) return fail("Provider configuration unavailable.",503);
      const grant=await redeem(pending.provider,this.env,client,pending.code,pending.verifier,pending.shop);
      const linked=await this.accounts();
      const existing=linked.find(a=>a.provider===pending.provider);
      if(!existing && linked.length>=20) return fail("Account limit reached.");
      const id=existing?.id ?? "edge_"+crypto.randomUUID();
      await this.store.put("account:"+id,{id,email:grant.label,provider:pending.provider,
        encrypted:await this.crypt(JSON.stringify(grant),id)});
      return json({ok:true});
    }
    const tokens=await this.token({code:pending.code,code_verifier:pending.verifier,grant_type:"authorization_code",redirect_uri:redirect});
    if(!tokens.refresh_token || !tokens.scope.split(" ").includes(googleScope(pending.provider))) return fail("Required scope was not granted.");
    const info=await fetch("https://openidconnect.googleapis.com/v1/userinfo",{headers:{Authorization:"Bearer "+tokens.access_token}});
    const profile=await info.json() as {email:string;email_verified:boolean};
    if(!info.ok || !profile.email_verified || !profile.email) return fail("Google email unavailable.");
    const accounts=await this.accounts();
    const id=accounts.find(a=>a.email===profile.email && a.provider===pending.provider)?.id ?? "edge_"+crypto.randomUUID();
    if(accounts.length>=20 && !accounts.some(a=>a.id===id)) return fail("Account limit reached.");
    await this.store.put("account:"+id,{id,email:profile.email,provider:pending.provider,encrypted:await this.crypt(tokens.refresh_token,id)});
    return json({ok:true});
  }
  async accounts(){return [...(await this.store.list<Account>({prefix:"account:"})).values()]}
  async read(provider:Provider, question:string,zone:string) {
    const label=services[provider];
    const list=(await this.accounts()).filter(a=>a.provider===provider);
    if(!list.length) return "Connect your "+label+" to check this.";
    if (/^(?:please )?(?:connect|link|integrate)\b/i.test(question.trim())) return label+" is connected.";
    const named=list.filter(a=>question.toLowerCase().includes(a.email.toLowerCase()));
    const account=named.length===1?named[0]:list.length===1&&!question.includes("@")?list[0]:null;
    if(!account) return "Which "+label+" account should I use? Specify the connected address.";
    try {
      if(!isGoogle(provider)){
        let grant=JSON.parse(await this.crypt(account.encrypted,account.id,true)) as Grant;
        if(grant.expires && grant.expires < Date.now()+30000) {
          const client=partnerConfig(provider,this.env,grant.shop);
          if(!grant.refresh || !client) return "Reconnect "+label+" to check this.";
          grant=await redeem(provider,this.env,client,"","",grant.shop,grant);
          const encrypted=await this.crypt(JSON.stringify(grant),account.id);
          const latest=await this.store.get<Account>("account:"+account.id);
          if(latest?.encrypted!==account.encrypted) return label+" connection changed. Try again.";
          await this.store.put("account:"+account.id,{...account,encrypted});
        }
        return await readPlatform(provider,grant.access,grant.shop);
      }
      const tokens=await this.token({refresh_token:await this.crypt(account.encrypted,account.id,true),grant_type:"refresh_token"});
      const headers={Authorization:"Bearer "+tokens.access_token,"Content-Type":"application/json"};
      if(provider==="gmail"){
        const days=Math.min(365,Number(question.match(/(?:last|past) (\d+) days?/i)?.[1]||7));
        const query=["in:inbox","newer_than:"+days+"d"];
        if(/unread/i.test(question)) query.push("is:unread");
        if(/inquir|enquir/i.test(question)) query.push("{inquiry enquiry inquiries enquiries}");
        if (/\brentals?\s+(?:inquir|enquir)/i.test(question)) query.push("{rental rentals}");
        const literal=question.match(/(?:matching|containing|subject)\s*:?\s*"([^"]{1,90})"/i)?.[1];
        if(literal) query.push('"'+literal+'"');
        const res=await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages?"+new URLSearchParams({
          q:query.join(" "),maxResults:"500",fields:"messages/id,nextPageToken"
        }),{headers});
        if(!res.ok) return "Gmail is unavailable. Check Gmail API access or reconnect.";
        const result=await res.json() as {messages?:unknown[];nextPageToken?:string};
        return "Gmail · "+(result.messages?.length??0)+(result.nextPageToken?"+":"")+" messages matching "+query.join(" ");
      }
      if(provider!=="google_calendar") return await readPlatform(provider,tokens.access_token);
      const slot=calendarSlot(question,zone);
      if(!slot) return "Specify the date, time range and time zone for Google Calendar, for example 2027-01-06 14:00–14:30 Dubai time.";
      const res=await fetch("https://www.googleapis.com/calendar/v3/freeBusy",{headers,method:"POST",body:JSON.stringify({...slot,items:[{id:"primary"}]})});
      const calendar=(await res.json() as {calendars?:{primary?:{busy?:unknown[];errors?:unknown[]}}}).calendars?.primary;
      if(!res.ok || !calendar?.busy || calendar.errors?.length) return "Google Calendar availability is unavailable.";
      return "Google Calendar · "+(calendar.busy.length?"Busy":"Free")+" ("+slot.timeMin+" to "+slot.timeMax+")";
    } catch {return label+" unavailable. Reconnect and try again."}
  }
  async schedule() {
    const browser=await this.store.get<Browser>("browser");
    const pending=await this.store.get<Pending>("pending");
    if(browser || pending) await this.store.setAlarm(Math.min(browser?.expires??Infinity,pending?.expires??Infinity));
  }
  async alarm(){
    for(const key of ["pending","browser"]){
      const value=await this.store.get<{expires:number}>(key);
      if(value && value.expires<=Date.now()) await this.store.delete(key);
    }
    await this.schedule();
  }
  async fire(path:string,body?:object){
    const res=await fetch(api+path,{method:body?"POST":"DELETE",headers:{
      Authorization:"Bearer "+this.env.FIRECRAWL_API_KEY,"Content-Type":"application/json"
    },body:body?JSON.stringify(body):undefined});
    if(!res.ok) throw Error("Browser unavailable");
    return await res.json() as {id:string;success:boolean;liveViewUrl:string;interactiveLiveViewUrl:string;stdout:string;exitCode:number};
  }
  async browser(path:string,method:string,data:Record<string,string>){
    const b=await this.store.get<Browser>("browser");
    const active=b && b.expires>Date.now()?b:null;
    const view=(item:Browser)=>({id:item.id,isRunning:true,status:"running",task:item.task,
      liveViewUrl:item.liveViewUrl,summary:item.summary,stdout:[item.summary],actionLog:[]});
    if(path==="/api/cloud-computer/sessions"){
      if(method==="GET") return json({sessions:active?[view(active)]:[]});
      if(method!=="POST" || !data.task?.trim() || data.task.length>1500) return fail("Enter a short browser task.");
      if(this.running) return fail("Browser is starting.",409);
      if(active) return active.task===data.task ? json({session:view(active),commandDeferred:false}):fail("End the existing session or wait two minutes.",409);
      this.running=true;
      try {
        const today=new Date().toISOString().slice(0,10);
        const usage=await this.store.get<{date:string;count:number}>("usage");
        const count=usage?.date===today?usage.count:0;
        if(count>=3) return fail("Daily browser limit reached.",429);
        const session=await this.fire("",{ttl:120,ttlInactivity:90,streamWebView:true});
        const liveViewUrl=session.interactiveLiveViewUrl || session.liveViewUrl;
        if(!session.id || !liveViewUrl || !/^https:\/\/(?:[a-z0-9-]+\.)+firecrawl\.dev\//i.test(liveViewUrl)) return fail("No live stream available.",503);
        const entry={id:"cc_"+crypto.randomUUID(),remote:session.id,liveViewUrl,task:data.task,expires:Date.now()+120000,summary:"Cloud browser ready."};
        await this.store.put("browser",entry);
        await this.store.put("usage",{date:today,count:count+1});
        await this.schedule();
        return json({session:view(entry),commandDeferred:true});
      }finally{this.running=false}
    }
    if(!active || !path.split("/").includes(active.id)) return fail("Session ended.",404);
    if(method==="GET") return json(view(active));
    if(method==="DELETE"){
      await this.fire("/"+encodeURIComponent(active.remote));
      await this.store.delete("browser");
      return json({ok:true});
    }
    const command=typeof data.command==="string"?data.command.trim():"";
    if(method!=="POST" || !command || command.length>1500) return fail("Enter a short browser instruction.");
    if(this.running) return fail("Wait for the previous step.",409);
    this.running=true;
    try {
      const code=browserInstruction(command);
      const result=await this.fire("/"+encodeURIComponent(active.remote)+"/execute",{language:"node",code});
      if(!result.success || result.exitCode!==0) return fail("Could not finish this browser step.",502);
      active.summary=result.stdout.trim().slice(0,350) || "Browser step completed.";
      if((await this.store.get<Browser>("browser"))?.id!==active.id) return fail("Session ended.",409);
      await this.store.put("browser",active);
      return json({ok:true,session:view(active)});
    }finally{this.running=false}
  }
  async fetch(request:Request){
    try {
      const path=new URL(request.url).pathname;
      const data=request.method==="POST"?await request.json() as Record<string,string>:{};
      if(path==="/api/integrations/connected") return json({integrations:(await this.accounts()).map(({id,email,provider})=>({id,accountName:email,provider,status:"active"})),websites:[]});
      if(path==="/read"){
        const question=data.question;
        const providers:Provider[]=recommendServices(question).filter(id=>id!=="gmail" && id!=="google_calendar");
        if(/\b(gmail|inbox|my emails?|unread mail)\b/i.test(question)) providers.push("gmail");
        if(/\b(calendar|free[ /-]busy|am i free)\b/i.test(question)) providers.push("google_calendar");
        return json({text:(await Promise.all(providers.map(p=>this.read(p,question,data.zone)))).join("\n")});
      }
      if(path.startsWith("/api/integrations/")) return await this.oauth(path,request.method==="GET"?{shop:new URL(request.url).searchParams.get("shop")||""}:data,request.headers.get("X-Rearvy-Handoff") || undefined);
      return await this.browser(path,request.method,data);
    }catch{return fail("Service unavailable. Retry or reconnect your account.",503)}
  }
}

// User text is serialized only as a value. Never send arbitrary executable code to a session.
export function browserInstruction(command:string){
  const raw=command.match(/\bhttps?:\/\/[^\s<>"]+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s<>"]*)?/i)?.[0]?.replace(/[.,;)]+$/,"");
  let step="";
  if(/^scroll (up|down)/i.test(command)) step="await page.mouse.wheel(0,"+(/up/i.test(command)?"-600":"600")+");";
  else if(/^click (?:the )?(?:link )?"[^"]{1,100}"$/i.test(command)) step='await page.getByRole("link",{name:'+JSON.stringify(command.split('"')[1])+',exact:true}).click({timeout:5000});';
  else if(!/^(?:read|show|get) (?:the )?(?:page )?title$/i.test(command)){
    const target=raw?new URL(/^https?:/i.test(raw)?raw:"https://"+raw):new URL("https://www.google.com/search?q="+encodeURIComponent(command.replace(/^(?:search for|look up) /i,"")));
    if(target.protocol!=="https:" || target.username || target.password || target.port || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(target.hostname) || /\.(local|internal|localhost)$/i.test(target.hostname)) throw Error("Invalid destination");
    step='await page.goto('+JSON.stringify(target.href)+',{waitUntil:"domcontentloaded",timeout:20000});';
  }
  return step+'console.log(await page.title());';
}

export function calendarSlot(q:string,zone:string){
  const natural=q.match(/\b(\d{1,2}) (January|February|March|April|May|June|July|August|September|October|November|December) (20\d\d)\b/i);
  const date=q.match(/\b20\d\d-\d\d-\d\d\b/)?.[0] || (natural?new Date(natural[0]+" UTC").toISOString().slice(0,10):"");
  const times=q.match(/\b([01]?\d|2[0-3]):([0-5]\d)\s*(?:-|–|—|to)\s*([01]?\d|2[0-3]):([0-5]\d)\b/i);
  if(!date || !times || /\b[ap]m\b/i.test(q)) return null;
  const tz=/\b(dubai|uae)\b/i.test(q)?"Asia/Dubai":/\b(india|ist)\b/i.test(q)?"Asia/Kolkata":/\b(utc|gmt)\b/i.test(q)?"UTC":zone||"UTC";
  const fmt=new Intl.DateTimeFormat("sv-SE",{timeZone:tz,dateStyle:"short",timeStyle:"medium",hourCycle:"h23"});
  const convert=(h:string,m:string)=>{
    const wall=date+"T"+h.padStart(2,"0")+":"+m+":00";
    const epoch=Date.parse(wall+"Z");
    const adjusted=new Date(2*epoch-Date.parse(fmt.format(epoch).replace(" ","T")+"Z"));
    if(fmt.format(adjusted).replace(" ","T")!==wall) throw Error("Invalid time");
    return adjusted.toISOString();
  };
  const timeMin=convert(times[1],times[2]),timeMax=convert(times[3],times[4]);
  return timeMin<timeMax?{timeMin,timeMax}:null;
}
