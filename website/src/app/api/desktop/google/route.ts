import { randomBytes } from "node:crypto";

type Pending = { renderer: string; expires: number; browser: string; integration: boolean; token?: string };
const sessions = new Map<string, Pending>();
const secret = () => randomBytes(32).toString("hex");

// Only the loopback desktop server participates. The browser never learns the
// polling key. Both capabilities expire together and a read consumes the token.
export async function POST(request: Request) {
  const host = request.headers.get("host");
  const origin = request.headers.get("origin");
  if (!host || !/^(127\.0\.0\.1|localhost):(?:3000|301[01])$/.test(host) ||
      origin !== "http://" + host || request.headers.get("content-type") !== "application/json" ||
      Number(request.headers.get("content-length")) > 12288) return new Response(null, {status: 403});
  const data = await request.json().catch(() => null);
  const now = Date.now();
  for (const [key, item] of sessions) if (item.expires <= now) sessions.delete(key);
  const reply = (value: object) => Response.json(value, {headers: {"Cache-Control": "no-store"}});
  const renderer = host.startsWith("127.") || host === "localhost:3000";
  if (renderer && data?.action === "begin") {
    if (sessions.size >= 16) return new Response(null, {status: 429});
    const key = secret(), browser = secret();
    const integration = data.purpose === "integration";
    const ttl = integration ? 600000 : 180000;
    sessions.set(key, {renderer: host, browser, integration, expires: now + ttl});
    setTimeout(() => sessions.delete(key), ttl).unref();
    return reply({key, browser});
  }
  if (host.startsWith("localhost:") && data?.action === "complete" &&
      typeof data.token === "string" && data.token.length < 10000 && data.token.length > 0) {
    for (const item of sessions.values()) {
      if (host !== item.renderer.replace("127.0.0.1:", "localhost:")) continue;
      if (item.browser !== data.browser || item.token) continue;
      if (item.integration !== (data.purpose === "integration")) continue;
      if (item.integration ? !/^[A-Za-z0-9_-]{43}$/.test(data.token) : data.token.length <= 100) continue;
      item.token = data.token;
      return reply({ok: true});
    }
  }
  if (renderer && data?.action === "poll") {
    const item = sessions.get(data.key);
    if (item?.renderer === host) {
      if (item.token) sessions.delete(data.key);
      return reply({token: item.token ?? null});
    }
  }
  return new Response(null, {status: 404});
}


// Only a one-time handoff proof travels here, never a Google credential.
export async function GET(request: Request) {
  if (!/^localhost:301[01]$/.test(request.headers.get("host") ?? "")) return new Response(null,{status:403});
  const nonce = secret();
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Rearvy</title><style nonce="${nonce}">body{color-scheme:dark;background:#101010;color:white;font:18px system-ui;text-align:center;margin:20vh auto}</style>
    <h1>Rearvy</h1><p role="status">Returning to Rearvy…</p>
    <script nonce="${nonce}">
      const [browser,token] = location.hash.slice(1).split(".");
      history.replaceState(null,"",location.pathname);
      fetch(location.pathname,{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action:"complete",purpose:"integration",browser,token})})
        .then(r=>{if(!r.ok) throw Error();document.querySelector("p").textContent="You can return to Rearvy.";window.close()})
        .catch(()=>{document.querySelector("p").textContent="Session expired. Try connecting again in Rearvy."});
    </script></html>`,{headers:{
      "Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer",
      "Content-Security-Policy":`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'`
    }});
}
