import { z } from "zod";

import { checkPublicApiRateLimit } from "@/lib/developer/public-api-rate-limit";
import { partnerApps } from "./registry";
import { hashSecret, PartnerError, validClientSecret } from "./store";

export const noStore = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

export function json(value: object, status = 200) {
  return Response.json(value, { headers: noStore, status });
}

export function failure(error: unknown) {
  if (error instanceof PartnerError) return json({ error: error.code }, error.status);
  if (error instanceof z.ZodError || error instanceof SyntaxError) return json({ error: "invalid_request" }, 400);
  console.error("[partner-apps] request failed");
  return json({ error: "temporarily_unavailable" }, 503);
}

// Limit streamed bodies as well as requests with Content-Length.
export async function readBody(request: Request, mediaType: string) {
  if (request.headers.get("content-type")?.split(";")[0]?.trim() !== mediaType ||
      Number(request.headers.get("content-length") ?? 0) > 8192 || !request.body) {
    throw new PartnerError(400, "invalid_request");
  }
  const reader = request.body.getReader();
  let length = 0;
  const decoder = new TextDecoder();
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return body + decoder.decode();
      length += value.byteLength;
      if (length > 8192) {
        await reader.cancel();
        throw new PartnerError(400, "invalid_request");
      }
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function formBody(request: Request) {
  const entries = new URLSearchParams(await readBody(request, "application/x-www-form-urlencoded"));
  if (new Set(entries.keys()).size !== entries.size) throw new PartnerError(400, "invalid_request");
  return Object.fromEntries(entries);
}

export function enabledApp(id: string) {
  const app = partnerApps().find((item) => item.enabled && item.id === id);
  if (!app) throw new PartnerError(404, "partner_unavailable");
  return app;
}

export function clientApp(clientId: string, secret: string) {
  const app = partnerApps().find((item) => item.enabled && item.clientId === clientId);
  if (!app || !validClientSecret(app, secret)) throw new PartnerError(401, "invalid_client");
  return app;
}

export async function limit(action: string, identity: string) {
  const result = await checkPublicApiRateLimit("partner:" + hashSecret(action + ":" + identity), "write");
  if (!result.success) throw new PartnerError(429, "too_many_requests");
}
