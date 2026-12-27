import type { NextRequest } from "next/server";
import { getAppOrigin } from "@/lib/utils/url";
import { createServerLogger } from "@/lib/server-logger";
import { requireServiceCaller, servicesApiJson } from "@/lib/services-api/caller";
import { hostedCallView } from "@/lib/services-api/hosted-calls";
import { createHostedCallDeps } from "@/lib/services-api/hosted-calls-deps";

export const runtime = "nodejs";

const log = createServerLogger("ServicesCallApi");

/** The current state of a call this app asked for, for this person. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ callId: string }> }) {
  const auth = await requireServiceCaller(request, "read");
  if (auth.error) return auth.error;
  try {
    const { callId } = await params;
    const call = await createHostedCallDeps().loadCall(callId);
    // Another app's or another person's call looks exactly like a missing one.
    if (!call || call.user_id !== auth.caller.userId || call.caller_id !== auth.caller.callerId) {
      return servicesApiJson(auth.requestId, { error: { type: "not_found", message: "No such call." } }, 404);
    }
    return servicesApiJson(
      auth.requestId,
      hostedCallView(call, getAppOrigin(request))
    );
  } catch (error) {
    log.error(`Unable to read a service call (${auth.requestId}):`, error);
    return servicesApiJson(auth.requestId, { error: { type: "server_error", message: "Unable to read this call." } }, 500);
  }
}
