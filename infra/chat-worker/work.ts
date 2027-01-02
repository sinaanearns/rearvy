import {recallBatch} from "./recall.ts";
import {flightResearch, groupQuote, integerCalculation} from "./execution.ts";
import {marketSymbol, marketOutcome} from "./market-report.ts";
import {pdfPrompt} from "./chat-tools.ts";
import {edgeChatUsage} from "./chat-usage.ts";
import {AnswerQueue} from "./answers.ts";

type Row = {id:string, updated_at:string, [field:string]: unknown};
type Cursor = Iterable<{value:string}>;
interface Storage {
  setAlarm(at:number):Promise<void>;
  sql: {exec(query:string, ...params:string[]): Cursor};
  transactionSync<T>(callback:()=>T):T;
}
interface Model {
  run(model:string,input:{text:string[]}):Promise<{data?:number[][]}>;
  run(model:string, input:{messages:{role:string,content:string}[],max_tokens:number}):Promise<{response?:unknown}>;
}
const subscriptionRequired = "Connect the desktop research helper to use your ChatGPT subscription.";
// Text inference cannot establish that a tool ran or a source was checked.
function missingCapability(task: string): string | undefined {
  if (/\b(?:use|using|via|through)\s+(?:(?:my|the|our|a)\s+)?chat\s*gpt\s+(?:plus\s+|pro\s+)?subscription\b/i.test(task) &&
      !/^(?:explain |describe )?how (?:to|do I|can I) use\b/i.test(task.trim())) {
    return subscriptionRequired;
  }
  if (/\b(?:search|browse|check) (?:the )?(?:web|internet)\b|\b(?:cite|verify|check|link to) (?:both |the |their |two )?(?:official |primary )(?:websites?|sources?|sites?|pages?)\b/i.test(task) ||
      /^(?:please\s+)?(?:research|look up)\b/i.test(task.trim()) &&
      /\b(?:prices?|pricing|current|latest|today|live|availability)\b/i.test(task)) {
    return "This worker cannot verify live sources. Paste the source text for a comparison.";
  }
}

class Failure extends Error {
  constructor(status:number,message:string){super(message);this.status=status}
  status:number;
}
function field(value:unknown, max:number, optional=false) {
  if (optional && value == null) return "";
  if (typeof value !== "string" || value.length > max || (!optional && !value.trim()))
    throw new Failure(400,"Check required fields and text length.");
  return value.trim();
}
export function workRoute(path:string) {
  return /^\/api\/(automations(?:\/[\w-]+\/run)?|cloud-computer\/sessions|work\/(coworkers(?:\/[\w-]+\/(start|instruct))?|missions(?:\/kill-switch|\/[\w-]+\/run)?|runs|tasks|pairing))$/.test(path);
}

// One SQLite-backed Durable Object per verified Firebase UID. No public service binding.
export class AccountWork {
  private answers:AnswerQueue;
  async alarm(){await this.answers.alarm();}
  private storage:Storage;
  private ai:Model;
  private busy=false;
  private readonly accountId:string;
  constructor(state:{storage:Storage,id:{toString():string}},env:{AI:Model}) {
    this.accountId=state.id.toString();
    this.storage=state.storage;
    this.ai=env.AI;
    this.answers=new AnswerQueue(this.storage,this.ai,()=>{this.dailyChatUsage("POST");});
    this.storage.sql.exec("CREATE TABLE IF NOT EXISTS records(kind TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(kind,id))");
  }
  private list(kind:string) {
    return [...this.storage.sql.exec("SELECT value FROM records WHERE kind=? ORDER BY rowid DESC LIMIT 100",kind)]
      .map(r=>JSON.parse(r.value) as Row);
  }
  private find(kind:string,id:string) {
    const row=[...this.storage.sql.exec("SELECT value FROM records WHERE kind=? AND id=?",kind,id)][0];
    if (!row) throw new Failure(404,"Item not found.");
    return JSON.parse(row.value) as Row;
  }
  private save(kind:string,fields:Record<string,unknown>,id:string=crypto.randomUUID()) {
    const row={...fields,id,updated_at:new Date().toISOString()};
    this.storage.sql.exec("INSERT OR REPLACE INTO records VALUES(?,?,?)",kind,id,JSON.stringify(row));
    return row;
  }
  private paused() {return this.list("switch")[0]?.active===true}
  private dailyChatUsage(method: "GET" | "POST") {
    const now = Date.now();
    const day = new Date(now).toISOString().slice(0, 10);
    // A single row per account rolls forward at UTC midnight. Updates are atomic.
    return this.storage.transactionSync(() => {
      const previous = this.list("daily-chat-usage")[0];
      const used = previous?.day === day ? Number(previous.used) : 0;
      const next = method === "POST" ? used + 1 : used;
      if (method === "POST") this.save("daily-chat-usage", {day, used: next}, "chat");
      return Response.json(edgeChatUsage(next, now));
    });
  }
  private presence() {
    const row=this.list("presence")[0];
    if (!row || row.pending!==false || Number(row.until)<=Date.now()) return [];
    return [{id:"browser",label:row.research ? "Desktop research" : "Desktop browser",platform:row.research ? "desktop" : "web",last_seen_at:row.updated_at,
      status:Date.now()-Date.parse(row.updated_at)<90000?"online":"offline"}];
  }
  private finishResearch(job:Row, summary:string, failed:boolean) {
    const run=this.find("runs",String(job.runId));
    this.save("runs",{...run,summary,status:failed?"failed":"completed",finished_at:new Date().toISOString()},run.id);
    if(job.automationId) {
      const automation=this.find("automations",String(job.automationId));
      this.save("automations",{...automation,result:summary},automation.id);
    }
    this.storage.sql.exec("DELETE FROM records WHERE kind=?","research");
  }
  private researchJob(cancel=false) {
    const job=this.list("research")[0];
    if(job && (cancel || Number(job.expires)<=Date.now())) {
      this.finishResearch(job,cancel?"Desktop research cancelled.":"Desktop research timed out.",true);
      return;
    }
    return job;
  }
  private companion(body:Record<string,unknown>) {
    const row=this.list("presence")[0];
    if (!row || Number(row.until)<=Date.now() || typeof body.key!=="string" || body.key!==row.key)
      throw new Failure(403,"Invalid or expired link.");
    if(body.action===(row.research?"claim-research":"claim") && row.pending===true) {
      const key=crypto.randomUUID();
      this.save("presence",{key,research:!!row.research,pending:false,until:Date.now()+3600000},"browser");
      return {key};
    }
    if(row.pending!==false) throw new Failure(403,"Invalid session.");
    if(body.action==="disconnect") {
      this.researchJob(true);
      this.storage.sql.exec("DELETE FROM records WHERE kind=?","presence");
    }
    else if(row.research && body.action==="poll") {
      this.save("presence",row,"browser");
      const job=this.researchJob();
      const pollId=field(body.pollId,64,true);
      if(!job || this.paused() || (job.claimed && (!pollId || pollId!==job.pollId))) return {ok:true};
      if(!job.claimed) this.save("research",{...job,claimed:true,pollId},job.id);
      return {runId:job.runId,task:this.find("runs",String(job.runId)).task,provider:job.provider};
    }
    else if(row.research && body.action==="finish") {
      if(row.lastFinished && row.lastFinished===body.runId && row.lastPoll===body.pollId) return {ok:true};
      const job=this.researchJob();
      if(!job?.claimed || job.runId!==body.runId || job.pollId!==(body.pollId ?? "") || this.paused()) throw new Failure(409,"Inactive research job.");
      const summary=field(body.summary,8000);
      const failed=body.failed!==false || !/https:\/\/[^\s/]+/i.test(summary);
      this.finishResearch(job,summary,failed);
      if(job.pollId) this.save("presence",{...row,lastFinished:job.runId,lastPoll:job.pollId},"browser");
    }
    else if(body.action==="heartbeat" && !row.research) this.save("presence",row,"browser");
    else throw new Failure(400,"Invalid action.");
    return {ok:true};
  }
  private read(path:string) {
    this.researchJob();
    switch(path) {
      case "/api/automations":return {automations:this.list("automations"),flows:[]};
      case "/api/work/coworkers":return {coworkers:this.list("coworkers"),abilities:[{id:"writing",name:"Writing"},{id:"analysis",name:"Text analysis"}]};
      case "/api/work/missions":return {missions:this.list("missions"),paused:this.paused(),actionRequests:[]};
      case "/api/work/missions/kill-switch":return {killSwitches:this.list("switch")};
      case "/api/work/runs":return {runs:this.list("runs").slice(0,25)};
      case "/api/work/tasks":return {tasks:this.list("tasks")};
      case "/api/work/pairing":return {localRuntime:false,devices:this.presence(),pairingAvailable:true,cloudAvailable:false};
      case "/api/cloud-computer/sessions":return {sessions:[]};
      default:throw new Failure(405,"Unsupported operation.");
    }
  }
  private async execute(source:string,task:string,worker?:Row,automation?:Row) {
    if(this.paused()) throw new Failure(409,"Work is paused. Resume work before trying again.");
    if(this.busy) throw new Failure(409,"Another task is running. Wait for it to finish, then retry.");
    this.busy=true;
    const generation=this.list("switch")[0]?.generation;
    const created_at=new Date().toISOString();
    try {
      if(this.researchJob()) throw new Failure(409,"Desktop research is already running.");
      const role=worker ? [worker.name,worker.role,worker.instructions].join("\n") : "";
      const reason = missingCapability(task);
      const pairedKey=this.list("presence")[0]?.key;
      const symbol = marketSymbol(task);
      const direct = symbol !== undefined ? await marketOutcome(symbol) : reason===subscriptionRequired ? undefined :
        (reason ? undefined : integerCalculation(task) ?? groupQuote(task)) ?? await flightResearch(task);
      const unavailable = direct ? direct.failed : !!reason;
      const session=this.list("presence")[0];
      if(generation!==this.list("switch")[0]?.generation) throw new Failure(409,"Work interrupted.");
      const subscription=reason===subscriptionRequired && /\b(research|compare|search|look up|check|find|verify)\b/i.test(task);
      if(symbol===undefined && (subscription || direct?.failed) && session?.research && session.key===pairedKey && session.pending===false &&
          Number(session.until)>Date.now()+15000 && Date.now()-Date.parse(session.updated_at)<30000) {
        return this.storage.transactionSync(()=>{
          const summary=direct?.response ?? "Queued for desktop research via Codex.";
          const run=this.save("runs",{task,source,summary,created_at,status:"queued"});
          this.save("research",{runId:run.id,automationId:automation?.id,provider:subscription?"codex":"operators",
            expires:Math.min(Number(session.until),Date.now()+180000)},"active");
          if(automation) this.save("automations",{...automation,result:summary},automation.id);
          this.trimRuns();
          return {action:"queued",run};
        });
      }
      const output=direct ?? (reason ? {response: reason} : await this.ai.run("@cf/meta/llama-3.1-8b-instruct-fast",{messages:[
        {role:"system",content:"Perform a text-only task. Return the deliverable without a preamble. " +
          "For calculations, give only the result and relevant units unless the user requests the steps. " +
          "For plans, check lead times and availability for each date before recommending options. " +
          "Multiply unit prices by quantities and add fixed fees once. Compare each full total with the budget. " +
          "Apply every constraint to fallbacks too. Exclude sold-out options in a sellout scenario. " +
          "If no option qualifies, say so and identify what must change. " +
          "No tools, scheduling, browsing or external actions are available. Never claim to have performed them.\n"+role},
        {role:"user",content:pdfPrompt(task) ?? task}
      ],max_tokens:768}));
      if(generation!==this.list("switch")[0]?.generation) throw new Failure(409,"Work interrupted.");
      if(typeof output.response!=="string" || !output.response.trim()) throw new Failure(503,"No result received.");
      const summary=output.response.trim().slice(0,8000);
      return this.storage.transactionSync(()=>{
        const status = unavailable ? "failed" : "completed";
        const run=this.save("runs",{task,source,summary,created_at,finished_at:new Date().toISOString(),status});
        this.trimRuns();
        if(automation) this.save("automations",{...automation,result:summary},automation.id);
        return {action:status,run};
      });
    } finally {this.busy=false}
  }
  private trimRuns() {
    this.storage.sql.exec("DELETE FROM records WHERE kind='runs' AND rowid NOT IN (SELECT rowid FROM records WHERE kind='runs' ORDER BY rowid DESC LIMIT 25)");
  }
  private async write(path:string,b:Record<string,unknown>) {
    const kind=path.split("/").at(-1)!;
    if(["automations","tasks","missions","coworkers"].includes(kind) && this.list(kind).length >= (kind==="coworkers"?20:100))
      throw new Failure(409,"Workspace limit reached.");
    switch(path) {
      case "/api/automations":return {automation:this.save(kind,{name:field(b.name,150),instruction:field(b.instruction,4000),schedule:"manual",status:"ready"})};
      case "/api/work/tasks":return {task:this.save(kind,{title:field(b.title,250),detail:field(b.detail,4000,true),created_at:new Date().toISOString(),status:"pending"})};
      case "/api/work/coworkers":{
        const abilities=Array.isArray(b.abilities)?["writing","analysis"].filter(a=>(b.abilities as unknown[]).includes(a)):[];
        return {coworker:this.save(kind,{name:field(b.name,120),role:field(b.role,250,true),instructions:field(b.instructions,4000,true),abilities,status:"idle"})};
      }
      case "/api/work/missions":{
        const coworker_id=b.coworkerId?this.find("coworkers",field(b.coworkerId,100)).id:undefined;
        return {mission:this.save(kind,{title:field(b.title,250),goal:field(b.goal,4000),coworker_id,status:"active",schedule_mode:"manual",version:1})};
      }
      case "/api/work/missions/kill-switch":{
        if(b.scope!=="user" || typeof b.active!=="boolean") throw new Failure(400,"Expected a user pause or resume.");
        if(b.expectedGeneration !== undefined && this.list("switch")[0]?.generation !== b.expectedGeneration)
          throw new Failure(409,"Work state changed. Check the current pause before retrying.");
        if(b.active) this.researchJob(true);
        return this.save("switch",{scope:"user",active:b.active,generation:crypto.randomUUID()},"user");
      }
      case "/api/work/pairing": {
        const research=b.action==="create-research-token";
        if(!research && b.action!=="create-token") throw new Failure(400,"Select create-token.");
        this.researchJob(true);
        const key=crypto.randomUUID();
        this.save("presence",{key,research,pending:true,until:Date.now()+300000},"browser");
        return {code:(research?"rearvy-research:":"https://rearvy-chat.sinaan030.workers.dev/pair#")+this.accountId+"."+key};
      }
      case "/api/cloud-computer/sessions":throw new Failure(409,"A computer runtime is not connected.");
    }
    const id=path.split("/").at(-2)!;
    if(path.startsWith("/api/automations/")){
      const item=this.find("automations",id);
      return this.execute("automation",String(item.instruction),undefined,item);
    }
    if(path.startsWith("/api/work/coworkers/"))
      return this.execute("coworker",field(path.endsWith("/start")?b.goal:b.text,4000),this.find("coworkers",id));
    if(path.startsWith("/api/work/missions/")){
      const mission=this.find("missions",id);
      if(mission.version!==b.expectedVersion) throw new Failure(409,"Refresh this mission.");
      return this.execute("mission",String(mission.goal),mission.coworker_id?this.find("coworkers",String(mission.coworker_id)):undefined);
    }
    throw new Failure(405,"Unsupported operation.");
  }
  async fetch(req:Request) {
    try {
      const path=new URL(req.url).pathname;
      if(path==="/internal/recall-batch" && req.method==="POST")return await recallBatch(req,this.ai,this.storage);
      if(path==="/internal/answers")return await this.answers.handle(req);
      if (path === "/internal/daily-chat-usage" && (req.method === "GET" || req.method === "POST")) {
        return this.dailyChatUsage(req.method);
      }
      if(path==="/internal/research" && req.method==="POST") {
        const body=await req.json() as {topic:unknown};
        const topic=field(body.topic,3800);
        return Response.json(await this.execute("chat","Use my ChatGPT subscription to research "+topic));
      }
      if(path==="/internal/presence" && req.method==="POST") {
        const body=await req.json() as Record<string,unknown>;
        return Response.json(this.storage.transactionSync(()=>this.companion(body)));
      }
      if(!workRoute(path)) throw new Failure(404,"Unknown operation.");
      if(req.method==="GET") return Response.json(this.read(path));
      if(req.method!=="POST") throw new Failure(405,"Unsupported operation.");
      const body=await req.json().catch(()=>null);
      if(!body || typeof body!=="object" || Array.isArray(body)) throw new Failure(400,"Invalid request.");
      return Response.json(await this.write(path,body as Record<string,unknown>));
    } catch(e) {
      const status = e instanceof Failure ? e.status : 503;
      const error = e instanceof Failure ? e.message : "Work service unavailable. Try again later.";
      // Android reads JSON error fields. Keep the desktop helper's plain-text protocol.
      return new URL(req.url).pathname === "/internal/presence"
        ? new Response(error, {status})
        : Response.json({error}, {status});
    }
  }
}
