import {publishedQuotes} from "./published-quotes.ts";

export type Outcome = { response: string; failed?: boolean };

// Handle only standalone integer operations. Leave units, context and compound
// expressions intact for the normal planner. No model quota for basic arithmetic.
export function integerCalculation(task: string): Outcome | undefined {
  const match = /^(?:(?:compute|calculate|what is)\s+)?(-?\d{1,15})\s*(plus|minus|times|multiplied by|[+*×-])\s*(-?\d{1,15})[?.!]?$/i.exec(task.trim());
  if (!match) return;
  const left = BigInt(match[1]), right = BigInt(match[3]);
  const op = match[2].toLowerCase();
  const value = op === "+" || op === "plus" ? left + right
    : op === "-" || op === "minus" ? left - right : left * right;
  return {response: value.toString()};
}

// Two-date quotes with a single group size, one shared fee and two ticket tiers.
// Decline ambiguous inputs rather than inferring prices from unrelated numbers.
export function groupQuote(task: string): Outcome | undefined {
  const text = task.toLowerCase().replace(/\b(two|one)\b/g, word => word === "two" ? "2" : "1");
  if (!/\btomorrow\b/.test(text) || !/\bnext week\b/.test(text) ||
      !/\badvance\b/.test(text) || !/\bregular\b/.test(text) ||
      !/\bsgd\b/.test(text) || !/\bbudget\b/.test(text)) return;
  const extract = (pattern: RegExp) => {
    const matches = [...text.matchAll(pattern)];
    return matches.length === 1 ? Number(matches[0][1]) : NaN;
  };
  const count = extract(/\b(\d+) (?:people|persons|guests|passengers)\b/g);
  const budget = extract(/\bsgd\s*(\d+)(?= budget| including| total budget)/g);
  const fee = extract(/\b(?:sgd\s*)?(\d+) (?:shared )?transport(?:ation)?\b/g);
  const regular = extract(/\bregular (?:sgd ?)?(\d+)\b/g);
  const regularAfter = extract(/\bsgd\s*(\d+) regular\b/g);
  const full = Number.isNaN(regular) ? regularAfter : regular;
  const advance = extract(/\badvance (?:sgd ?)?(\d+)\b/g);
  const early = Number.isNaN(advance) ? extract(/\bsgd\s*(\d+) (?:per person |each person |each )?booked\b/g) : advance;
  const days = extract(/\b(\d+) days (?:notice|ahead|in advance)\b/g);
  if (![count,budget,fee,full,early,days].every(n => Number.isInteger(n) && n > 0 && n < 1000000) ||
      early >= full || days < 2 || days > 7 || /\b(?:tax|discount|children|per person transport|transport per|usd|aed)\b|\d[.,]\d/.test(text)) return;
  const price = (rate:number) => {
    const total = count * rate + fee;
    return count+" × "+rate+" + "+fee+" = SGD "+total+" ("+
      (total === budget ? "on budget" : "SGD "+Math.abs(total-budget)+(total > budget ? " over" : " under"))+")";
  };
  const affordable = count * early + fee <= budget;
  const gap = count * full + fee - budget;
  return {response:[
    "Tomorrow: regular only. "+price(full)+". Advance requires "+days+" days.",
    "Next week: advance if available. "+price(early)+".",
    affordable ? "Choose next week at the advance rate." : "Neither option fits the budget.",
    "If advance sells out: "+(gap > 0 ? "no affordable option for all "+count+". Increase the budget by SGD "+gap+" for regular tickets." : "use regular tickets on either date."),
  ].join("\n")};
}

const venues = [
  {name:"Singapore",urls:["https://sgbooking.altitudex.com/productList?type=1","https://online.iflysingapore.com/productList?type=1"],
   parse(text:string) {
     const result = text.match(/\bChallenge 2 skydives per pax(?:(?!Challenge Ultimate).){0,650}?From \$\s*(\d+) min\. (\d+) day\(s\) adv\. \$\s*(\d+) Usual Price/i);
     return result && "Challenge, 2 flights. From SGD "+result[1]+" with "+result[2]+" days’ notice, usual SGD "+result[3]+". Flight duration unverified.";
   }},
  {name:"Dubai",urls:["https://www.iflyme.com/en/packages","https://iflyme.com/en/packages/first-time-flyers","https://www.iflyme.com/en/packages/first-time-flyers"],
   parse(text:string) {
     const result = text.match(/standard package:\s*a two minutes flight.{0,500}?2 flights.{0,220}?AED\s*(\d+)(?: AED\s*(\d+))? per person/i);
     return result && "Standard, 2 flights, 2 minutes total. AED "+(result[2] ?? result[1])+" per person.";
   }},
];

// Only fetch public operator pages. Never forward the user's text, cookies or account.
async function readQuote(url:string, parse:(text:string)=>string|null, signal:AbortSignal) {
  const result = await fetch(url,{redirect:"manual",signal,headers:{Accept:"text/html","Accept-Language":"en"}});
  if (!result.ok || !result.body || !result.headers.get("content-type")?.includes("text/html")) {
    await result.body?.cancel();
    throw new Error("Operator page unavailable");
  }
  const reader = result.body.getReader();
  const decoder = new TextDecoder();
  let html = "";
  let bytes = 0;
  const extract = () => parse(html.replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi," ")
    .replace(/<[^>]*(?:>|$)/g," ").replace(/&nbsp;|\s+/gi," ").replace(/\s+/g," ").trim());
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) {
        html += decoder.decode();
        const details=extract();
        if (details) return {url,details};
        throw new Error("Package not found");
      }
      bytes += value.byteLength;
      if (bytes > 5500000) throw new Error("Operator page too large");
      const previous=html.length;
      html += decoder.decode(value,{stream:true});
      // The booking page embeds several megabytes of images after the price.
      // Stop as soon as a complete quote appears, including across chunk boundaries.
      if (/usual\s+price|per\s+person/i.test(html.slice(Math.max(0,previous-32)))) {
        const details=extract();
        if (details) return {url,details};
      }
    }
  } finally { await reader.cancel().catch(()=>{}); }
}

async function liveQuote(venue:typeof venues[number], timeoutMs = 45000) {
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),timeoutMs);
  try {
    return await Promise.any(venue.urls.map(url=>readQuote(url,venue.parse,controller.signal)));
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export async function fetchQuotes() {
  return Promise.all(venues.map(async venue=>{
    return {name:venue.name,...await liveQuote(venue),checked:new Date().toISOString()};
  }));
}

// Calculate only simple, single-size groups from live per-person package prices.
function groupEstimate(task:string, details:string):string {
  const numbers = ["zero","one","two","three","four","five","six","seven","eight","nine","ten"];
  const words = task.toLowerCase().replace(/\b[a-z]+\b/g, word =>
    numbers.includes(word) ? String(numbers.indexOf(word)) : word);
  const match = words.match(/\bfor ([1-9]\d?) (?:people|persons|guests|flyers)\b/);
  if (!match || words.match(/\d+/g)?.length !== 1) return "";
  const count = Number(match[1]);
  const rates = [...details.matchAll(/\b(SGD|AED) (\d+)\b/g)];
  if (!rates.length) return "";
  const totals = rates.map(([,currency,price]) => currency+" "+Number(price)*count);
  return "\nEstimate for "+count+" people at the listed rates, in order: "+totals.join(", ")+".";
}

export async function flightResearch(task:string, timeoutMs = 45000):Promise<Outcome|undefined> {
  if (!/\b(?:research|look up|find|cite|verify|compare|check)\b/i.test(task) || !/\b(?:indoor sky\s*diving|ifly)\b/i.test(task) || !/\b(?:price|prices|pricing|cost|costs)\b/i.test(task)) return;
  const requested = venues.filter(v=>new RegExp("\\b"+v.name+"\\b","i").test(task));
  if (!requested.length) return;
  // A saved quote can satisfy an explicit estimate request only. Never promote
  // an offline lookup to a live verification or silently relax freshness.
  const acceptsSaved = /\b(?:saved|cached|previously published) (?:prices|quotes|rates|estimates) (?:are |is )?(?:ok(?:ay)?|acceptable|fine|allowed)\b/i.test(task) &&
    !/\b(?:live|today|current|latest|verify|verified|real.time|fresh|not|never|no)\b/i.test(task);
  const quotes = await Promise.all(requested.map(async v=>{
    const source = await liveQuote(v, timeoutMs).catch(()=>null);
    const cached = publishedQuotes.find(p=>p.name===v.name && v.urls.includes(p.url) &&
      Date.parse(p.checked)<=Date.now() && Date.now()-Date.parse(p.checked)<7*86400000);
    if (!source && cached) return {satisfied:acceptsSaved,line:v.name+": saved "+cached.checked.slice(0,10)+
      ", live check unavailable. "+cached.details+groupEstimate(task,cached.details)+"\n"+cached.url};
    return {satisfied:!!source, line:v.name+": "+(source ? source.details+groupEstimate(task,source.details)+"\n"+source.url :
      "Price and flight time unverified.\n"+v.urls.join("\n"))};
  }));
  return {response:quotes.map(q=>q.line).join("\n\n"),failed:quotes.some(q=>!q.satisfied)};
}

