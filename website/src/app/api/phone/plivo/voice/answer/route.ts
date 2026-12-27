import { NextRequest, NextResponse } from "next/server";

import { stepToXml } from "@/lib/phone/conversation";
import { isGenuinePlivoRequest, parseWebhookBody, webhookUrlFor } from "@/lib/phone/webhook";
import { createVoiceFlow } from "@/lib/phone/voice-runtime";
import { platformKillSwitch } from "@/lib/platform/kill-switch-runtime";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("PlivoVoiceAnswer");

const xml = (body: string) => new NextResponse(body, { headers: { "Content-Type": "text/xml" } });
const goodbye = `<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`;

/**
 * Plivo calls this when an outbound call we placed is answered (`?cid=` is our
 * ID for the call). The request must carry a valid Plivo signature or it is
 * refused before anything is read. The call only talks if it reached the number
 * we were authorised to call, and it always opens by saying it is an AI.
 */
export async function POST(request: NextRequest) {
  const params = parseWebhookBody(await request.text());
  if (!isGenuinePlivoRequest(request, params)) return new NextResponse("Forbidden", { status: 403 });

  const id = request.nextUrl.searchParams.get("cid") ?? "";
  try {
    if ((await platformKillSwitch.status()).paused) return xml(goodbye);
    const result = await createVoiceFlow().answerOutbound({ id, calledNumber: params.To ?? "" });
    if (!result.state) return xml(goodbye);
    const turnUrl = webhookUrlFor(request, "/api/phone/plivo/voice/turn", `?cid=${encodeURIComponent(id)}`);
    return xml(stepToXml(result.step, { country: result.state.country, actionUrl: turnUrl }));
  } catch (error) {
    log.error("Answering an outbound call failed:", error);
    return xml(goodbye);
  }
}
