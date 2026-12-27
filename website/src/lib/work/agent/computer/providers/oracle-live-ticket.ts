import "server-only";

import { createHmac } from "node:crypto";

import { oracleComputerNameFor, oracleHostConfigured } from "./oracle-host-client";

type Env = Record<string, string | undefined>;

export const LIVE_TICKET_SECONDS = 120;

/**
 * Must match `signTicket` in infra/oracle-desktop-host/live.mjs: the browser carries this instead of the host
 * secret, and it names one computer and expires within two minutes.
 */
export function signLiveTicket(secret: string, name: string, expiresAt: number) {
  const payload = Buffer.from(JSON.stringify({ n: name, e: expiresAt })).toString("base64url");
  return `${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`;
}

/** The WebSocket address the browser's viewer connects to, or null when the live view is not available. */
export function liveViewUrl(userId: string, env: Env = process.env, now = Date.now()): string | null {
  if (!oracleHostConfigured(env)) return null;
  const secret = env.ORACLE_DESKTOP_TOKEN?.trim() ?? "";
  const base = (env.ORACLE_DESKTOP_PUBLIC_URL ?? env.ORACLE_DESKTOP_URL ?? "").trim().replace(/\/+$/, "");
  if (!secret || !base) return null;
  const socketBase = base.replace(/^http/i, "ws");
  const ticket = signLiveTicket(secret, oracleComputerNameFor(userId), now + LIVE_TICKET_SECONDS * 1000);
  return `${socketBase}/live?ticket=${encodeURIComponent(ticket)}`;
}
