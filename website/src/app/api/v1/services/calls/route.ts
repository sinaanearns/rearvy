import type { NextRequest } from "next/server";
import { z } from "zod";
import { readPublicApiJson } from "@/lib/developer/public-api-response";
import { getAppOrigin } from "@/lib/utils/url";
import { createServerLogger } from "@/lib/server-logger";
import { requireServiceCaller, servicesApiJson } from "@/lib/services-api/caller";
import { createHostedCall, hostedCallView } from "@/lib/services-api/hosted-calls";
import { createHostedCallDeps } from "@/lib/services-api/hosted-calls-deps";

export const runtime = "nodejs";
export const maxDuration = 120;

const log = createServerLogger("ServicesCallsApi");

const CallRequest = z.object({
  tool: z.string().min(3).max(160),
  arguments: z.record(z.string(), z.unknown()).default({}),
  /** Retrying with the same key finds the same call instead of running it again. */
  idempotency_key: z.string().min(8).max(200),
});

/**
 * Asks Rearvy to run a registered tool for the signed-in person.
 *
 * Answers 200 with the result when it may run at once. Answers 202 with
 * `approval_url` when the person must approve it on Rearvy first: the first
 * time this app uses the service for them, and every time for a tool that
 * changes data or costs money. Poll `GET /api/v1/services/calls/{id}`.
 */
export async function POST(request: NextRequest) {
  const auth = await requireServiceCaller(request, "write");
  if (auth.error) return auth.error;
  try {
    const parsed = CallRequest.safeParse(await readPublicApiJson(request, 256 * 1024));
    if (!parsed.success) {
      return servicesApiJson(
        auth.requestId,
        { error: { type: "invalid_request", message: "Send tool, arguments, and idempotency_key." } },
        400
      );
    }
    const result = await createHostedCall(createHostedCallDeps(), auth.caller, {
      toolName: parsed.data.tool,
      arguments: parsed.data.arguments,
      idempotencyKey: parsed.data.idempotency_key,
    });
    if (!result.ok) {
      return servicesApiJson(auth.requestId, { error: { type: result.code, message: result.message } }, result.status);
    }
    const view = hostedCallView(result.call, getAppOrigin(request));
    return servicesApiJson(auth.requestId, view, result.call.status === "awaiting_approval" ? 202 : 200);
  } catch (error) {
    log.error(`Unable to create a service call (${auth.requestId}):`, error);
    return servicesApiJson(auth.requestId, { error: { type: "server_error", message: "Unable to run this tool." } }, 500);
  }
}
