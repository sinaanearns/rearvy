import {marketReport, marketSymbol} from "./market-report.ts";
import {flightResearch} from "./execution.ts";

type Account = {fetch(request: Request): Promise<Response>};
type Row = {id:string; name?:string; title?:string; role?:string; version?:number; status?:string; summary?:string; task?:string; label?:string};
type Result = {error?:string; run?:Row; paused?:boolean} & Partial<Record<"coworkers"|"missions"|"automations"|"tasks"|"runs"|"devices", Row[]>>;

const help = [
  "Employees — /employees or @Name: task",
  "Create an employee — /hire Name | Role | Instructions",
  "Tasks — /tasks or /task Title | Details",
  "Missions — /missions, /mission Title | Goal or /run mission Title",
  "Automations — /automations, /automation Name | Instructions or /run automation Name",
  "Recent work — /runs",
  "Computer — /computer or /computer research topic",
  "Staffing — /manpower for recruitment, placements, shifts, quotes and billing",
  "Market data — /trade RELIANCE.NS",
  "Documents — /pdf topic, then preview or download the document in chat."
].join("\n");

const collections = {
  employees: "coworkers", tasks:"tasks", missions:"missions",
  runs:"runs", automations:"automations", computer:"devices"
} as const;

function endpoint(key:typeof collections[keyof typeof collections]) {
  return key === "automations" ? "/api/automations" : "/api/work/" + (key === "devices" ? "pairing" : key);
}

export {pdfPrompt} from "../../website/src/lib/chat/formal-document-prompt.ts";

// Keep conversational price questions on the same evidence path as explicit comparisons.
function venueLookup(input: string) {
  const request = input.trim().replace(/^(?:(?:can|could|would) you )?(?:please )?/i, "");
  if (!/^(?:compare|research|look up|find|verify|check|cite|what (?:is|are)|how much (?:does|do|is|are))\b/i.test(request)) return;
  return flightResearch("Check " + request, 12000);
}

// Only the current user's explicit input can dispatch work. Never interpret model output as a command.
export async function chatTools(input:string, getAccount:()=>Account, previousQuestion?:string):Promise<string|undefined> {
  const text = input.trim();
  if (/^(?:which (?:of )?(?:those |these |the )?prices did you verify|did you verify (?:those |these |the )?prices)[?.!]*$/i.test(text)) {
    // Only repeat a read-only operator lookup, never a previous command or delegation.
    const evidence = previousQuestion && await venueLookup(previousQuestion);
    return evidence ? "I can’t confirm the earlier figures. Here is a fresh source check:\n" + evidence.response
      : "I can’t verify those earlier prices from the available sources.";
  }
  const quote = marketSymbol(text);
  if (quote !== undefined) return marketReport(quote);
  const delegation = /^(?:@|\/employee\s+|(?:ask|tell|have) (?:my )?employee )([^:\n]{1,120}?)\s*(?::| to )\s*(.+)$/is.exec(text);
  if (!delegation && /^@[^:\n]{1,120}:$/.test(text)) return "Add a task after the employee name.";
  if (!delegation && !/^\/(?:tools|employees?|tasks?|missions?|runs?|automations?|computer|hire)(?:\s|$)/i.test(text) &&
      !/^(?:show|list)(?: me)? (?:my )?employees[.?!]?$/i.test(text)) {
    // Use the same public operator sources as background research. Keep partial
    // results and unavailable-source warnings instead of guessing missing prices.
    return (await venueLookup(text))?.response;
  }
  const command = text.startsWith("/") ? text.split(/\s/,1)[0].slice(1).toLowerCase() : "employees";
  const arg = text.slice(command.length+1).trim();
  if (command === "tools") return help;
  const account = getAccount();
  async function call(path:string, data?:object):Promise<Result> {
    const res = await account.fetch(new Request("https://work.internal"+path,
      data ? {method:"POST",body:JSON.stringify(data)} : undefined));
    const result = await res.json() as Result;
    if (!res.ok) throw new WorkspaceError(result.error || "Workspace unavailable.");
    return result;
  }
  async function run(path:string, data:object, label:string) {
    const {run} = await call(path,data);
    if (!run?.summary) throw new WorkspaceError("No task result returned.");
    return label+" · "+run.status+"\n\n"+run.summary+(run.status==="queued" ? "\n\nCheck /runs for the result." : "");
  }
  try {
    const start = /^\/run (mission|automation) (.+)$/i.exec(text);
    if (delegation || start) {
      const key = delegation ? "coworkers" : start![1].toLowerCase()==="mission" ? "missions" : "automations";
      const name = (delegation?.[1] ?? start![2]).trim().toLowerCase();
      const path = endpoint(key);
      const rows = (await call(path))[key] ?? [];
      const matches = rows.filter(row=>(row.name ?? row.title)?.toLowerCase()===name || row.id===name);
      if (matches.length!==1) return matches.length ? "Multiple matches. Use the ID from the list." : "No match. Check /"+(delegation?"employees":key)+".";
      const row = matches[0];
      return await run(path+"/"+row.id+(delegation?"/start":"/run"),
        delegation ? {goal:delegation[2]} : {expectedVersion:row.version},row.name ?? row.title ?? name);
    }
    if (command==="computer" && /^research\s+./i.test(arg)) {
      return await run("/internal/research",{topic:arg.slice(9).trim()},"Desktop research");
    }
    if (command in collections) {
      const key = collections[command as keyof typeof collections];
      const result = await call(endpoint(key));
      const rows = result[key] ?? [];
      const lines = rows.map(row=>{
        const name = row.name ?? row.title ?? row.label;
        if (key==="runs") return row.status+" · "+row.task+"\n"+row.summary;
        const repeated = rows.some(other=>other.id!==row.id && (other.name ?? other.title)?.toLowerCase()===name?.toLowerCase());
        return [name,row.role,row.status,repeated?row.id:null].filter(Boolean).join(" · ");
      });
      const hint = key==="coworkers" ? "Send @Name: task or /hire Name | Role | Instructions." :
        key==="devices" ? "Pair the desktop research helper in Employees, then use /computer research topic. Windows controls require the desktop app." :
        key==="missions" && result.paused ? "Work is paused." : "";
      return [lines.join("\n\n").slice(0,8500) || "No "+command+" found.",hint].filter(Boolean).join("\n\n");
    }
    const [title, ...rest] = arg.split("|").map(s=>s.trim());
    const detail = rest.join(" | ");
    if (title && detail) {
      switch(command) {
        case "hire": await call(endpoint("coworkers"),{name:title,role:rest[0],instructions:rest.slice(1).join(" | "),abilities:["writing","analysis"]}); break;
        case "mission": await call(endpoint("missions"),{title,goal:detail}); break;
        case "automation": await call(endpoint("automations"),{name:title,instruction:detail}); break;
        case "task": await call(endpoint("tasks"),{title,detail}); break;
        default: return help;
      }
      return "Created "+(command==="hire"?"employee":command)+" · "+title;
    }
    return help;
  } catch (error) {
    return error instanceof WorkspaceError ? error.message : "Workspace unavailable. Check /runs before retrying.";
  }
}

class WorkspaceError extends Error {}

