import { NextResponse, type NextRequest } from "next/server";
import { clearOAuthSessionCookies, getOAuthSessionUserId } from "@/lib/integrations/oauth-session";
import { getAppOrigin } from "@/lib/utils/url";
import { adminDb } from "@/lib/firebase/admin";
import {
  exchangeSlackCode,
  persistSlackConnection,
  listSlackChannels,
  type SlackConfig,
} from "@/lib/integrations/slack/client";
import { runSlackSync } from "@/lib/integrations/slack/sync";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("SlackCallbackApi");

export async function GET(request: NextRequest) {
  const prefix = "slack_oauth";
  const finish = (result: string) => {
    const response = NextResponse.redirect(new URL("/integrations?slack=" + result, getAppOrigin(request)));
    clearOAuthSessionCookies(response, prefix);
    return response;
  };
  const uid = getOAuthSessionUserId(request, prefix);
  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  if (!uid || !code || !state || state !== request.cookies.get(prefix + "_state")?.value)
    return finish("error");
  try {
    const redirectUri = process.env.SLACK_REDIRECT_URI;
    if (!redirectUri) return finish("error");

    const auth = await exchangeSlackCode(code, redirectUri);
    const scopes = [
      "channels:read",
      "channels:history",
      "groups:read",
      "groups:history",
      "im:read",
      "mpim:read",
      "chat:write",
      "users:read",
      "team:read",
    ];

    const integrationId = await persistSlackConnection(adminDb, uid, auth.teamId, auth.accessToken, scopes);

    const config: SlackConfig = {
      accessToken: auth.accessToken,
      botUserId: auth.botUserId,
      teamId: auth.teamId,
    };

    try {
      const channels = await listSlackChannels(config);
      await runSlackSync(adminDb, uid, integrationId, config, channels);
    } catch (syncErr) {
      log.warn("Slack channel sync failed during connect.", syncErr);
    }

    log.info("Slack connected.", { userId: uid, integrationId });
    return finish("connected");
  } catch {
    return finish("error");
  }
}
