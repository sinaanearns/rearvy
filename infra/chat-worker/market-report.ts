type Chart = {
  meta?: {regularMarketTime?:number; regularMarketPrice?:number; currency?:string; symbol?:string};
  indicators?: {quote?: {close?:unknown[]}[]};
};

export function marketSymbol(text:string) {
  const command = /^\/(?:trade|quote|market)\b\s*(.*)$/i.exec(text);
  if (command) return command[1];
  const request = /^(?:what(?:'s| is) (?:the )?)?(?:current |latest |live )?(?:(?:stock |share )?price (?:of|for)|(?:stock|market) quote for)\s+([\w.\-^=]+)\??$/i.exec(text)
    ?? /^([\w.\-^=]+) (?:stock |share )price(?: today)?\??$/i.exec(text);
  return request?.[1];
}

export async function marketReport(input:string, request:typeof fetch=fetch) {
  return (await marketOutcome(input,request)).response;
}

export async function marketOutcome(input:string, request:typeof fetch=fetch) {
  const ticker = input.trim().toUpperCase();
  if (!/^[A-Z0-9^][A-Z0-9.=^-]{0,19}$/.test(ticker)) {
    return {failed:true,response:"Use /trade SYMBOL, for example /trade RELIANCE.NS, /trade AAPL or /trade BTC-USD."};
  }
  const unavailable = {failed:true,response:"No verified market data for "+ticker+". Check the exchange suffix or try again later."};
  try {
    const res = await request("https://query1.finance.yahoo.com/v8/finance/chart/"+encodeURIComponent(ticker)+"?interval=1d&range=1mo",{
      headers:{"User-Agent":"Mozilla/5.0 Rearvy"},signal:AbortSignal.timeout(6000),redirect:"error"
    });
    if (!res.ok) return unavailable;
    const data = await res.json() as {chart?:{result?:Chart[]}};
    const chart = data.chart?.result?.[0];
    const meta = chart?.meta;
    const price = meta?.regularMarketPrice;
    if (meta?.symbol?.toUpperCase()!==ticker || !meta.regularMarketTime || !meta.currency ||
        typeof price!=="number" || !Number.isFinite(price)) return unavailable;
    const closes = chart?.indicators?.quote?.[0]?.close?.filter((v):v is number=>typeof v==="number" && Number.isFinite(v)) ?? [];
    const lines = [ticker+" · "+price+" "+meta.currency, "As of "+new Date(meta.regularMarketTime*1000).toISOString().replace("T"," ").replace(".000Z"," UTC")];
    if (closes.length>=5) {
      const recent = closes.slice(-5).map(n=>Number(n.toPrecision(8)));
      lines.push("Last 5 daily closes: "+recent.join(", "),
        "5-session average: "+(recent.reduce((sum,n)=>sum+n,0)/5).toFixed(4));
    }
    lines.push("Yahoo Finance · Quotes may be delayed. Read only.",
      "https://finance.yahoo.com/quote/"+encodeURIComponent(ticker)+"/");
    return {failed:false,response:lines.join("\n")};
  } catch { return unavailable; }
}
