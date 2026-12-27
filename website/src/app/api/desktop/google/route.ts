import { randomBytes } from "node:crypto";

type Pending = { expires: number; browser: string; token?: string };
const sessions = new Map<string, Pending>();
const secret = () => randomBytes(32).toString("hex");

// Only the loopback desktop server participates. The browser never learns the
// polling key. Both capabilities expire together and a read consumes the token.
export async function POST(request: Request) {
  const host = request.headers.get("host");
  const origin = request.headers.get("origin");
  if (!host || !/^(127\.0\.0\.1|localhost):301[01]$/.test(host) ||
      origin !== "http://" + host || request.headers.get("content-type") !== "application/json" ||
      Number(request.headers.get("content-length")) > 12288) return new Response(null, {status: 403});
  const data = await request.json().catch(() => null);
  const now = Date.now();
  for (const [key, item] of sessions) if (item.expires <= now) sessions.delete(key);
  const reply = (value: object) => Response.json(value, {headers: {"Cache-Control": "no-store"}});
  if (host.startsWith("127.") && data?.action === "begin") {
    if (sessions.size >= 16) return new Response(null, {status: 429});
    const key = secret(), browser = secret();
    sessions.set(key, {browser, expires: now + 180000});
    setTimeout(() => sessions.delete(key), 180000).unref();
    return reply({key, browser});
  }
  if (host.startsWith("localhost:") && data?.action === "complete" &&
      typeof data.token === "string" && data.token.length < 10000 && data.token.length > 100) {
    for (const item of sessions.values()) {
      if (item.browser !== data.browser || item.token) continue;
      item.token = data.token;
      return reply({ok: true});
    }
  }
  if (host.startsWith("127.") && data?.action === "poll") {
    const item = sessions.get(data.key);
    if (item) {
      if (item.token) sessions.delete(data.key);
      return reply({token: item.token ?? null});
    }
  }
  return new Response(null, {status: 404});
}
