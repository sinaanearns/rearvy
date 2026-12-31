import { NextResponse, type NextRequest } from "next/server";
import { clearOAuthSessionCookies, getOAuthSessionUserId } from "@/lib/integrations/oauth-session";
import { getAppOrigin } from "@/lib/utils/url";
import { adminDb } from "@/lib/firebase/admin";
import { exchangeNotionCode, persistNotionConnection, searchNotion } from "@/lib/integrations/notion/client";
import { runNotionSync } from "@/lib/integrations/notion/sync";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("NotionCallbackApi");

export async function GET(request: NextRequest) {
  const prefix = "notion_oauth";
  const finish = (result: string) => {
    const response = NextResponse.redirect(new URL("/integrations?notion=" + result, getAppOrigin(request)));
    clearOAuthSessionCookies(response, prefix);
    return response;
  };
  const uid = getOAuthSessionUserId(request, prefix);
  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  if (!uid || !code || !state || state !== request.cookies.get(prefix + "_state")?.value)
    return finish("error");
  try {
    const redirectUri = process.env.NOTION_REDIRECT_URI;
    if (!redirectUri) return finish("error");

    const auth = await exchangeNotionCode(code, redirectUri);
    const scopes = ["page:read", "page:write"];

    const integrationId = await persistNotionConnection(adminDb, uid, auth.accessToken, scopes, {
      id: auth.workspaceId,
      name: auth.workspaceName,
    });

    try {
      const pages = await searchNotion({ accessToken: auth.accessToken }, "", 20);
      await runNotionSync(adminDb, uid, integrationId, { accessToken: auth.accessToken }, pages);
    } catch (syncErr) {
      log.warn("Notion page sync failed during connect.", syncErr);
    }

    log.info("Notion connected.", { userId: uid, integrationId });
    return finish("connected");
  } catch {
    return finish("error");
  }
}
