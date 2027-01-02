import {decode,frame,maxRequest,maxResponse} from "./staffing-frame.ts";

interface SocketState {
  acceptWebSocket(socket: WebSocket): void;
  getWebSockets(): WebSocket[];
}

type Pending = { socket: WebSocket; finish: (response: Response) => void };
const unavailable = () => Response.json({error: "Staffing host unavailable. Check the last result before retrying."}, {status:503});

export class StaffingRelay {
  private state: SocketState;
  private pending = new Map<string, Pending>();
  constructor(state: SocketState) { this.state = state; }

  async fetch(req: Request) {
    if (req.method === "GET" && req.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const pair = new WebSocketPair();
      for (const old of this.state.getWebSockets()) old.close(1000, "Reconnected");
      this.state.acceptWebSocket(pair[1]);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    const socket = this.state.getWebSockets().find(s => s.readyState === 1);
    if (!socket || req.method !== "POST") return unavailable();
    const size = Number(req.headers.get("content-length"));
    if (!(size > 0 && size <= maxRequest)) return new Response(null, {status:413});
    if (this.pending.size >= 3) return Response.json({error:"Staffing busy."},{status:429});
    const id = crypto.randomUUID();
    return new Promise<Response>((resolve) => {
      const finish = (response: Response) => {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve(response);
      };
      const timer = setTimeout(() => finish(unavailable()), 90000);
      this.pending.set(id, {socket, finish});
      void req.arrayBuffer().then(body => {
        if (!this.pending.has(id)) return;
        if (body.byteLength !== size) return finish(unavailable());
        socket.send(frame({id, authorization:req.headers.get("authorization"), type:req.headers.get("content-type")}, body));
      }).catch(() => finish(unavailable()));
    });
  }

  webSocketMessage(socket: WebSocket, data: string | ArrayBuffer) {
    try {
      if (typeof data === "string") throw Error("Expected binary");
      const {header,body} = decode(data,maxResponse);
      const job = this.pending.get(String(header.id));
      if (!job || job.socket !== socket) return;
      const headers = new Headers({"X-Content-Type-Options":"nosniff"});
      if (typeof header.type === "string") headers.set("Content-Type",header.type);
      if (typeof header.disposition === "string") headers.set("Content-Disposition",header.disposition);
      job.finish(new Response(body,{status:Number(header.status),headers}));
    } catch {
      this.webSocketError(socket);
    }
  }

  webSocketClose(socket: WebSocket) {
    for (const job of this.pending.values()) if (job.socket === socket) job.finish(unavailable());
  }
  webSocketError(socket: WebSocket) {
    this.webSocketClose(socket);
    socket.close(1011,"Invalid relay response");
  }
}

export async function validHost(req: Request, fingerprint?: string) {
  const token = req.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!fingerprint || !token || req.headers.has("origin") || req.method !== "GET" ||
      req.headers.get("Upgrade")?.toLowerCase() !== "websocket") return false;
  const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,"0")).join("") === fingerprint;
}
