import { NextRequest, NextResponse } from "next/server";
import { finishClaudeLink, getClaudeConfig, claudeRedirectUri } from "@/lib/integrations/claude-linked";
import { CLAUDE_MANAGEMENT_PATH } from "@/lib/integrations/claude-client";
import { CLAUDE_FLOW_COOKIE, claudeCallbackMatches, parseClaudeFlowCookie } from "@/lib/integrations/claude-protocol";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const { state, returnToAndroid } = parseClaudeFlowCookie(request.cookies.get(CLAUDE_FLOW_COOKIE)?.value);
  const matches = Boolean(state && claudeCallbackMatches(query, state));
  const config = getClaudeConfig();
  const redirect = new URL(returnToAndroid ? CLAUDE_MANAGEMENT_PATH : "/chat/new", claudeRedirectUri);
  let result = "failed";
  if (config && matches && state) {
    try {
      const code = query.has("error") ? null : query.get("code");
      result = await finishClaudeLink(config, state, code) ? "connected" : "cancelled";
    } catch {
      // Keep OAuth credentials and provider internals out of browser URLs.
    }
  }
  redirect.searchParams.set("claude_link", result);
  const response = NextResponse.redirect(redirect, { headers: { "Cache-Control": "no-store" } });
  if (matches) {
    response.cookies.set(CLAUDE_FLOW_COOKIE, "", {
      secure: true, httpOnly: true, sameSite: "lax", path: "/", maxAge: 0,
    });
  }
  return response;
}
