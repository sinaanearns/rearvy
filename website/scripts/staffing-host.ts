import WebSocket from "ws";
import { NextRequest } from "next/server";
import { POST } from "../src/app/api/manpower/route";
import { pollStaffing } from "../src/lib/manpower/sync";
import { cleanup } from "../src/lib/manpower/store";
import { decode, frame, maxRequest, maxResponse } from "../../infra/chat-worker/staffing-frame";

const endpoint = "wss://rearvy-chat.sinaan030.workers.dev/internal/staffing-host";
const info = (event: string) => console.log(new Date().toISOString(), event);

async function respond(ws: WebSocket, data: ArrayBuffer) {
  const { header, body } = decode(data, maxRequest);
  const { id, authorization, type } = header;
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id) ||
      typeof authorization !== "string" || !authorization.startsWith("Bearer ") ||
      typeof type !== "string") throw Error("Invalid request");
  let response: Response;
  try {
    response = await POST(new NextRequest("https://www.rearvy.com/api/manpower", {
      method: "POST", headers: { authorization, "content-type": type, "content-length": String(body.byteLength) }, body,
    }));
  } catch {
    response = Response.json({error:"Unable to process staffing request."},{status:503});
  }
  let bytes = await response.arrayBuffer();
  if (bytes.byteLength > maxResponse) {
    response = Response.json({error:"Export too large. Select fewer rows."},{status:413});
    bytes = await response.arrayBuffer();
  }
  if (ws.readyState === WebSocket.OPEN) ws.send(frame({
    id, status:response.status, type:response.headers.get("content-type"),
    disposition:response.headers.get("content-disposition"),
  },bytes));
  info("response " + response.status);
}

let delay = 1000;
let busy = 0;
function connect(secret: string) {
  const ws = new WebSocket(endpoint, {
    headers: {Authorization:"Bearer " + secret}, handshakeTimeout:15000,
    maxPayload:maxRequest + 16388, perMessageDeflate:false, followRedirects:false,
  });
  ws.binaryType = "arraybuffer";
  let alive = true;
  const timer = setInterval(() => {
    if (!alive) return ws.terminate();
    if (ws.readyState === WebSocket.OPEN) { alive = false; ws.ping(); }
  },30000);
  ws.on("pong",() => { alive = true; });
  ws.on("open",() => { info("online"); });
  ws.on("message", (data, binary) => {
    if (!binary || !(data instanceof ArrayBuffer) || busy >= 3) return ws.terminate();
    busy++;
    void respond(ws,data).catch(() => ws.terminate()).finally(() => { busy--; });
  });
  ws.on("error", () => info("transport error"));
  const started = Date.now();
  ws.on("close", () => {
    clearInterval(timer);
    if (Date.now() - started > 60000) delay = 1000;
    info("offline");
    setTimeout(() => connect(secret), delay);
    delay = Math.min(delay * 2,60000);
  });
}

let failures = 0;
async function poll() {
  try {
    const result = await pollStaffing();
    info("poll checked=" + result.checked + " failed=" + result.failed);
    await cleanup();
    failures = 0;
  } catch (error) {
    failures = Math.min(3, failures + 1);
    info(error instanceof Error && "code" in error && error.code === 8
      ? "storage quota exhausted" : "poll or cleanup failed");
  } finally { setTimeout(poll,300000 * 2 ** failures); }
}

const secret = process.env.REARVY_STAFFING_TOKEN;
delete process.env.REARVY_STAFFING_TOKEN;
if (!secret || !/^[a-f0-9]{64}$/.test(secret) || process.env.REARVY_STAFFING_HOST !== "1" ||
    !process.env.FIREBASE_SERVICE_ACCOUNT || process.env.FIRESTORE_EMULATOR_HOST ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST) throw Error("Invalid host configuration");
connect(secret);
void poll();
