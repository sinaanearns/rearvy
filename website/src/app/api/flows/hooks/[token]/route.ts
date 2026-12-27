import { after, NextResponse, type NextRequest } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { createRateLimiter } from "@/lib/redis";
import { createServerLogger } from "@/lib/server-logger";
import { FlowRunner } from "@/lib/flows/runner";
import { WEBHOOK_MAX_BODY_BYTES, handleWebhook } from "@/lib/flows/webhooks";

/**
 * Public entry point for automations that start from a webhook trigger.
 *
 * The URL contains an unguessable token (only its hash is stored). Everything
 * else (method, shared-secret or HMAC authentication, rate limits, body size,
 * idempotency, ownership) is enforced by `handleWebhook`.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const log = createServerLogger("FlowWebhookRoute");
const limiter = createRateLimiter({ tokens: 120, window: "1 m", prefix: "@rearvy/flow-hooks" });

async function handle(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > WEBHOOK_MAX_BODY_BYTES) {
    return NextResponse.json({ error: "The request body is too large (limit 256 KB)." }, { status: 413 });
  }

  let rawBody = "";
  try {
    rawBody = request.method === "GET" || request.method === "HEAD" ? "" : await request.text();
  } catch {
    return NextResponse.json({ error: "The request body could not be read." }, { status: 400 });
  }

  const headers: Record<string, string> = {};
  request.headers.forEach((value, name) => {
    headers[name.toLowerCase()] = value;
  });
  const query: Record<string, string> = {};
  request.nextUrl.searchParams.forEach((value, name) => {
    query[name] = value;
  });
  const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || null;

  try {
    const result = await handleWebhook(
      adminDb,
      new FlowRunner({ db: adminDb }),
      { token, method: request.method, query, headers, rawBody, ip },
      { rateLimit: async (key) => (await limiter.limit(key)).success }
    );
    if (result.afterResponse) {
      const finish = result.afterResponse;
      after(async () => {
        try {
          await finish();
        } catch (error) {
          log.error("Webhook run failed after the response was sent:", error);
        }
      });
    }
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    log.error("Webhook handling failed:", error);
    return NextResponse.json({ error: "The request could not be processed." }, { status: 500 });
  }
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
