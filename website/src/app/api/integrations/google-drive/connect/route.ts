import { NextResponse, type NextRequest } from "next/server";
import { randomBytes } from "crypto";

import { requireAuth } from "@/lib/firebase/middleware";
import { getGoogleOAuthAuthorizationRedirectUri } from "@/lib/integrations/google-oauth";
import { setOAuthSessionCookies } from "@/lib/integrations/oauth-session";
import { isGoogleIntegrationConfigured } from "@/lib/integrations/provider-config";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("GoogleDriveConnectApi");

export async function GET(request: NextRequest) {
  try {
    const { user, error } = await requireAuth(request);
    if (error) return error;

    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!isGoogleIntegrationConfigured() || !clientId) {
      return NextResponse.json(
        {
          error:
            "Google integration is not configured. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.",
        },
        { status: 503 }
      );
    }

    const state = randomBytes(16).toString("hex");
    const redirectUri = getGoogleOAuthAuthorizationRedirectUri(request);

    // `drive.file` scopes access to files this app creates or the user opens
    // with it, rather than the whole Drive. Read access to existing files is
    // requested separately and read-only.
    const scopes = [
      "https://www.googleapis.com/auth/drive.file",
      ...(request.nextUrl.searchParams.get("staffing") === "1" ? ["https://www.googleapis.com/auth/spreadsheets"] : []),
      "https://www.googleapis.com/auth/drive.readonly",
      "https://www.googleapis.com/auth/userinfo.email",
      "https://www.googleapis.com/auth/userinfo.profile",
    ].join(" ");

    const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authUrl.searchParams.set("client_id", clientId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", scopes);
    authUrl.searchParams.set("access_type", "offline");
    // Always offer the account picker, so a second account can be connected.
    authUrl.searchParams.set("prompt", "select_account consent");
    authUrl.searchParams.set("state", state);

    const response = NextResponse.json({ url: authUrl.toString() });
    setOAuthSessionCookies(response, "gdrive_oauth", state, user!.uid);
    return response;
  } catch (err) {
    log.error("Google Drive connect error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Internal server error" },
      { status: 500 }
    );
  }
}
