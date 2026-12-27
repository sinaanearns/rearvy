import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { resolveRequestTenant } from "@/lib/tenancy/context";
import {
  beginClaudeLink, ClaudeLinkError, claudeRedirectUri, getClaudeConfig, getClaudeLink, unlinkClaude,
} from "@/lib/integrations/claude-linked";
import { CLAUDE_FLOW_COOKIE, CLAUDE_FLOW_TTL, claudeFlowCookieValue } from "@/lib/integrations/claude-protocol";

export const runtime = "nodejs";

function errorResponse(error: unknown) {
  if (error instanceof ClaudeLinkError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  return NextResponse.json({ error: "Claude linking is temporarily unavailable." }, { status: 503 });
}

export async function GET(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;
  const config = getClaudeConfig();
  if (!config) return NextResponse.json({ available: false }, { headers: { "Cache-Control": "no-store" } });
  try {
    const tenant = await resolveRequestTenant(user);
    const link = await getClaudeLink(config, tenant);
    return NextResponse.json({
      available: true,
      linked: Boolean(link?.connectionId && link.profileId),
      canManage: tenant.role === "owner",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    return errorResponse(cause);
  }
}

export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;
  if (request.nextUrl.origin !== new URL(claudeRedirectUri).origin) {
    return NextResponse.json({ error: "Open Rearvy at www.rearvy.com to link Claude." }, { status: 400 });
  }
  const config = getClaudeConfig();
  if (!config) return errorResponse(null);
  try {
    const tenant = await resolveRequestTenant(user);
    const { url, state } = await beginClaudeLink(config, tenant, user);
    const response = NextResponse.json({ url }, { headers: { "Cache-Control": "no-store" } });
    response.cookies.set(CLAUDE_FLOW_COOKIE, claudeFlowCookieValue(
      state,
      request.nextUrl.searchParams.get("return_to") === "android",
    ), {
      secure: true, httpOnly: true, sameSite: "lax", path: "/", maxAge: CLAUDE_FLOW_TTL,
    });
    return response;
  } catch (cause) {
    return errorResponse(cause);
  }
}

export async function DELETE(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;
  const config = getClaudeConfig();
  if (!config) return errorResponse(null);
  try {
    await unlinkClaude(config, await resolveRequestTenant(user));
    return new NextResponse(null, { status: 204 });
  } catch (cause) {
    return errorResponse(cause);
  }
}
