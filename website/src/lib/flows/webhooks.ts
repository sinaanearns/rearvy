import { createHmac, timingSafeEqual } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { createServerLogger } from "@/lib/server-logger";
import { truncate } from "./json";
import type { FlowRunner } from "./runner";
import { createSecretStore } from "./secrets";
import { getFlowById, lookupWebhook, shortHash } from "./store";
import { webhookItems } from "./triggers";
import { FlowError } from "./types";

const log = createServerLogger("FlowWebhooks");

export const WEBHOOK_MAX_BODY_BYTES = 256 * 1024;
const RATE_PER_MINUTE = 60;

export type WebhookRequest = {
  token: string;
  method: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  rawBody: string;
  ip: string | null;
};

export type WebhookResult = {
  status: number;
  body: Record<string, unknown>;
  /** Work to finish after the response has been sent (the run itself, for immediate mode). */
  afterResponse?: () => Promise<unknown>;
};

const windows = new Map<string, number[]>();

/** A per-instance sliding window. It backstops the shared limiter when Redis is absent. */
export function localRateLimit(key: string, limit = RATE_PER_MINUTE, now = Date.now()): boolean {
  const cutoff = now - 60_000;
  const recent = (windows.get(key) ?? []).filter((t) => t > cutoff);
  if (recent.length >= limit) {
    windows.set(key, recent);
    return false;
  }
  recent.push(now);
  windows.set(key, recent);
  if (windows.size > 5_000) {
    for (const [k, times] of windows) if (times.every((t) => t <= cutoff)) windows.delete(k);
  }
  return true;
}

export function resetWebhookRateLimits() {
  windows.clear();
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

const DROPPED_HEADERS = /^(authorization|cookie|set-cookie|x-rearvy-secret|x-signature|x-hub-signature.*|host|connection|content-length|x-forwarded-.*|x-real-ip|cf-.*|x-vercel-.*|forwarded|via)$/i;

export function cleanWebhookHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (DROPPED_HEADERS.test(name)) continue;
    out[name.toLowerCase()] = truncate(value, 500);
    if (Object.keys(out).length >= 30) break;
  }
  return out;
}

export function parseWebhookBody(rawBody: string, contentType: string): unknown {
  if (!rawBody) return null;
  if (/json/i.test(contentType)) {
    try {
      return JSON.parse(rawBody);
    } catch {
      return rawBody;
    }
  }
  if (/x-www-form-urlencoded/i.test(contentType)) {
    return Object.fromEntries(new URLSearchParams(rawBody));
  }
  return rawBody;
}

const NOT_FOUND: WebhookResult = { status: 404, body: { error: "Not found" } };

export async function handleWebhook(
  db: Firestore,
  runner: FlowRunner,
  request: WebhookRequest,
  options: { rateLimit?: (key: string) => Promise<boolean> } = {}
): Promise<WebhookResult> {
  const tokenKey = shortHash("hook", request.token);
  if (!localRateLimit(`t:${tokenKey}`) || (request.ip && !localRateLimit(`i:${shortHash(request.ip)}`, 120))) {
    return { status: 429, body: { error: "Too many requests" } };
  }
  if (options.rateLimit && !(await options.rateLimit(tokenKey))) {
    return { status: 429, body: { error: "Too many requests" } };
  }
  if (Buffer.byteLength(request.rawBody) > WEBHOOK_MAX_BODY_BYTES) {
    return { status: 413, body: { error: "The request body is too large (limit 256 KB)." } };
  }

  const hook = await lookupWebhook(db, request.token);
  if (!hook) return NOT_FOUND;
  const flow = await getFlowById(db, hook.flowId);
  if (!flow || flow.user_id !== hook.userId) return NOT_FOUND;
  const node = flow.definition.nodes.find((n) => n.name === hook.node && n.type === "trigger.webhook");
  if (!node) return NOT_FOUND;
  if (flow.status !== "active") return { status: 409, body: { error: "This automation is not active." } };

  const params = node.parameters as { method?: string; auth?: string; secretName?: string; responseMode?: string };
  const configured = String(params.method ?? "POST").toUpperCase();
  if (configured !== "ANY" && configured !== request.method.toUpperCase()) {
    return { status: 405, body: { error: `This webhook accepts ${configured} requests.` } };
  }

  const auth = params.auth ?? "none";
  if (auth !== "none") {
    const secrets = createSecretStore(db, flow.user_id);
    let secret: string | undefined;
    try {
      secret = params.secretName ? (await secrets.resolve([params.secretName]))[params.secretName] : undefined;
    } catch {
      secret = undefined;
    }
    if (!secret) {
      log.warn(`Webhook for ${flow.id} needs secret ${params.secretName} but it is not available.`);
      return { status: 401, body: { error: "Unauthorized" } };
    }
    if (auth === "secret_header") {
      const given = request.headers["x-rearvy-secret"] ?? "";
      if (!given || !safeEqual(given, secret)) return { status: 401, body: { error: "Unauthorized" } };
    } else if (auth === "hmac_sha256") {
      const given = (request.headers["x-signature"] ?? "").replace(/^sha256=/i, "").toLowerCase();
      const expected = createHmac("sha256", secret).update(request.rawBody).digest("hex");
      if (!given || !safeEqual(given, expected)) return { status: 401, body: { error: "Unauthorized" } };
    }
  }

  const items = webhookItems({
    method: request.method.toUpperCase(),
    query: request.query,
    headers: cleanWebhookHeaders(request.headers),
    body: parseWebhookBody(request.rawBody, request.headers["content-type"] ?? ""),
  });
  const idempotencyKey = (request.headers["idempotency-key"] ?? "").slice(0, 128);
  const runId = idempotencyKey ? `hook_${shortHash(flow.id, node.name, idempotencyKey)}` : undefined;

  try {
    if (params.responseMode === "last_node") {
      const outcome = await runner.start({ flow, mode: "webhook", triggerNode: node.name, items, runId, budgetMs: 25_000, notify: true });
      if (!outcome.created) return { status: 200, body: { accepted: true, runId: outcome.run.id, duplicate: true } };
      if (outcome.run.status === "success") {
        const first = outcome.resultItems[0]?.json ?? {};
        return { status: 200, body: { ...first, runId: outcome.run.id } };
      }
      if (outcome.run.status === "failed") return { status: 500, body: { error: "The automation failed.", runId: outcome.run.id } };
      return { status: 202, body: { accepted: true, status: outcome.run.status, runId: outcome.run.id } };
    }

    const outcome = await runner.start({ flow, mode: "webhook", triggerNode: node.name, items, runId, deferred: true });
    if (!outcome.created) return { status: 200, body: { accepted: true, runId: outcome.run.id, duplicate: true } };
    return {
      status: 202,
      body: { accepted: true, runId: outcome.run.id },
      afterResponse: () => runner.execute(outcome.run.id, { budgetMs: 40_000, notify: true }),
    };
  } catch (error) {
    if (error instanceof FlowError && error.code === "limit") return { status: 429, body: { error: truncate(error.message, 200) } };
    if (error instanceof FlowError && error.code === "validation") return { status: 400, body: { error: truncate(error.message, 200) } };
    log.error(`Webhook for ${flow.id} failed:`, error);
    return { status: 500, body: { error: "The automation could not be started." } };
  }
}
