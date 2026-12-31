import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { requireAuth } from "@/lib/firebase/middleware";
import { setOAuthSessionCookies } from "@/lib/integrations/oauth-session";
import { authorizeUrl, brokerConfig } from "@/lib/industry/alpaca";
export async function GET(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;
  const cfg = brokerConfig();
  if (!cfg || request.nextUrl.origin !== new URL(cfg.redirect_uri).origin)
    return NextResponse.json(
      { error: "Configure Alpaca OAuth on the signed-in web origin." },
      { status: 503 },
    );
  const state = randomBytes(32).toString("hex");
  const response = NextResponse.json(
    { url: authorizeUrl(cfg.client_id, cfg.redirect_uri, state) },
    { headers: { "Cache-Control": "no-store" } },
  );
  setOAuthSessionCookies(response, "alpaca_oauth", state, user.uid);
  return response;
}
