import { NextRequest, NextResponse } from "next/server";
import { getUserFromRequest } from "@/lib/firebase/server";
import { createServerLogger } from "@/lib/server-logger";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import {
  createUnavailableOutboundCallResult,
  parseOutboundCallRequest,
} from "@/lib/calls/outbound-call";

const log = createServerLogger("OutboundCallApi");

export async function POST(request: NextRequest) {
  try {
    const { data, error } = await getUserFromRequest(request);
    if (error || !data.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const parsed = parseOutboundCallRequest(await readJsonRecord(request));
    if (!parsed.ok) {
      return NextResponse.json(
        { code: "invalid_outbound_call_request", error: parsed.error },
        { status: 400 }
      );
    }

    // The previous route returned success after configuration was detected even
    // though it never made a provider request. Keep the capability disabled
    // until a verified, approval-aware call bridge is available.
    const unavailable = createUnavailableOutboundCallResult();
    return NextResponse.json(unavailable.body, { status: unavailable.status });
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    log.error("Failed to request outbound call", error);
    return NextResponse.json({ error: "Failed to request outbound call" }, { status: 500 });
  }
}
