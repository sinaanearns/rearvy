import { NextRequest, NextResponse } from "next/server";

import { stepToXml } from "@/lib/phone/conversation";
import { isGenuinePlivoRequest, parseWebhookBody, publicWebhookUrl } from "@/lib/phone/webhook";
import { createVoiceFlow } from "@/lib/phone/voice-runtime";
import { platformKillSwitch } from "@/lib/platform/kill-switch-runtime";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";
export const maxDuration = 30;

const log = createServerLogger("PlivoVoiceTurn");

const xml = (body: string) => new NextResponse(body, { headers: { "Content-Type": "text/xml" } });
const hangup = `<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`;

/**
 * Plivo calls this each time the person has spoken (or stayed silent), with what
 * they said in `Speech`. We work out the reply and answer with the next XML.
 * Unsigned requests are refused. A fault never leaves the person on a silent
 * line: it hangs up instead.
 */
export async function POST(request: NextRequest) {
  const params = parseWebhookBody(await request.text());
  if (!isGenuinePlivoRequest(request, params)) return new NextResponse("Forbidden", { status: 403 });

  const id = request.nextUrl.searchParams.get("cid") ?? "";
  try {
    // A paused platform ends calls in progress rather than keep spending.
    if ((await platformKillSwitch.status()).paused) return xml(hangup);
    // Only speech counts as input; a keypress is ignored rather than guessed at.
    const speech = params.InputType === "dtmf" ? "" : (params.Speech ?? "");
    const result = await createVoiceFlow().turn({ id, speech });
    if (!result.state) return xml(hangup);
    const actionUrl = publicWebhookUrl(request);
    return xml(stepToXml(result.step, { country: result.state.country, actionUrl }));
  } catch (error) {
    log.error("Handling a call turn failed:", error);
    return xml(hangup);
  }
}
