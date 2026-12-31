import { NextRequest, NextResponse } from "next/server";
import {
  getOAuthSessionUserId,
  clearOAuthSessionCookies,
} from "@/lib/integrations/oauth-session";
import { brokerConfig, linkPaperAccount } from "@/lib/industry/alpaca";
export async function GET(request: NextRequest) {
  const uid = getOAuthSessionUserId(request, "alpaca_oauth"),
    cfg = brokerConfig();
  const params = request.nextUrl.searchParams;
  const state = params.get("state"),
    code = params.get("code");
  let linked = false;
  if (
    cfg &&
    uid &&
    state &&
    code &&
    !params.has("error") &&
    state === request.cookies.get("alpaca_oauth_state")?.value &&
    request.nextUrl.origin === new URL(cfg.redirect_uri).origin
  ) {
    try {
      await linkPaperAccount(uid, code);
      linked = true;
    } catch {
      /* Never echo provider credentials. */
    }
  }
  const reply = new NextResponse(
    linked
      ? "Paper account connected. Return to Rearvy Chat and run /broker."
      : "Unable to connect. Return to Rearvy Chat and restart /broker.",
    {
      status: linked ? 200 : 400,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    },
  );
  clearOAuthSessionCookies(reply, "alpaca_oauth");
  return reply;
}
