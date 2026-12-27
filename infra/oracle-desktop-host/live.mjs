// The live view: a browser (noVNC) talks WebSocket to this host, and the host pipes it to the VNC server inside
// that one client's container. The browser never holds the host secret; it holds a short-lived ticket that names
// one computer and is signed with the secret.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";

import { isValidName } from "./actions.mjs";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_FRAME = 1024 * 1024;

const b64url = (buffer) => Buffer.from(buffer).toString("base64url");

/** `<payload>.<signature>`, payload = base64url({ n: computer name, e: expiry ms }). */
export function signTicket(secret, name, expiresAt) {
  const payload = b64url(JSON.stringify({ n: name, e: expiresAt }));
  return `${payload}.${b64url(createHmac("sha256", secret).update(payload).digest())}`;
}

/** The computer name a ticket allows, or null when it is forged, expired or malformed. */
export function verifyTicket(secret, ticket, now = Date.now()) {
  if (typeof ticket !== "string") return null;
  const [payload, signature, ...extra] = ticket.split(".");
  if (!payload || !signature || extra.length > 0) return null;
  const wanted = Buffer.from(b64url(createHmac("sha256", secret).update(payload).digest()));
  const given = Buffer.from(signature);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
  try {
    const { n, e } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof n !== "string" || !isValidName(n) || typeof e !== "number" || e < now) return null;
    return n;
  } catch {
    return null;
  }
}

/** One unfragmented server-to-client frame. */
export function encodeFrame(payload, opcode = 0x2) {
  const length = payload.length;
  let header;
  if (length < 126) header = Buffer.from([0x80 | opcode, length]);
  else if (length < 65_536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([header, payload]);
}

/** Incremental parser for client-to-server frames (always masked). Returns { frames, rest } or throws on abuse. */
export function decodeFrames(buffer) {
  const frames = [];
  let offset = 0;
  for (;;) {
    if (buffer.length - offset < 2) break;
    const first = buffer[offset];
    const second = buffer[offset + 1];
    const opcode = first & 0x0f;
    const masked = (second & 0x80) !== 0;
    let length = second & 0x7f;
    let cursor = offset + 2;
    if (length === 126) {
      if (buffer.length - cursor < 2) break;
      length = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (length === 127) {
      if (buffer.length - cursor < 8) break;
      const big = buffer.readBigUInt64BE(cursor);
      if (big > BigInt(MAX_FRAME)) throw new Error("Frame too large.");
      length = Number(big);
      cursor += 8;
    }
    if (length > MAX_FRAME) throw new Error("Frame too large.");
    if (!masked) throw new Error("Client frames must be masked.");
    if (buffer.length - cursor < 4 + length) break;
    const mask = buffer.subarray(cursor, cursor + 4);
    const payload = Buffer.from(buffer.subarray(cursor + 4, cursor + 4 + length));
    for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
    frames.push({ opcode, payload, fin: (first & 0x80) !== 0 });
    offset = cursor + 4 + length;
  }
  return { frames, rest: buffer.subarray(offset) };
}

/**
 * Handles an HTTP upgrade to `/live?ticket=...`. `isRunning(name)` says whether the desktop is up and
 * `touch(name)` keeps it from being idled while someone watches.
 */
export function handleLiveUpgrade(request, socket, { secret, isRunning, touch, command = "docker" }) {
  const reject = (status, text) => {
    socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  };
  const url = new URL(request.url ?? "/", "http://host");
  if (url.pathname !== "/live") return reject(404, "Not Found");
  const key = request.headers["sec-websocket-key"];
  if (typeof key !== "string" || request.headers.upgrade?.toLowerCase() !== "websocket") return reject(400, "Bad Request");
  const name = verifyTicket(secret, url.searchParams.get("ticket"));
  if (!name) return reject(401, "Unauthorized");

  void isRunning(name).then((running) => {
    if (!running) return reject(409, "Conflict");
    const accept = createHash("sha1").update(key + GUID).digest("base64");
    const wantsBinary = String(request.headers["sec-websocket-protocol"] ?? "").split(",").map((p) => p.trim()).includes("binary");
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n${wantsBinary ? "Sec-WebSocket-Protocol: binary\r\n" : ""}\r\n`,
    );
    socket.setNoDelay(true);
    const pipe = spawn(command, ["exec", "-i", name, "python3", "/usr/local/bin/vncpipe.py"], { stdio: ["pipe", "pipe", "ignore"] });
    let pending = Buffer.alloc(0);
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      pipe.kill();
      socket.destroy();
    };
    pipe.stdout.on("data", (chunk) => {
      touch(name);
      for (let i = 0; i < chunk.length; i += 60_000) socket.write(encodeFrame(chunk.subarray(i, i + 60_000)));
    });
    pipe.on("exit", close);
    pipe.on("error", close);
    pipe.stdin.on("error", () => undefined);
    socket.on("data", (chunk) => {
      try {
        const parsed = decodeFrames(Buffer.concat([pending, chunk]));
        pending = Buffer.from(parsed.rest);
        for (const frame of parsed.frames) {
          if (frame.opcode === 0x8) return close();
          if (frame.opcode === 0x9) socket.write(encodeFrame(frame.payload, 0xa));
          else if (frame.opcode === 0x1 || frame.opcode === 0x2 || frame.opcode === 0x0) pipe.stdin.write(frame.payload);
        }
      } catch {
        close();
      }
    });
    socket.on("close", close);
    socket.on("error", close);
  });
}
