import { NextResponse, type NextRequest } from "next/server";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import {
  createDeveloperOAuthClient,
  listDeveloperOAuthClients,
} from "@/lib/developer/oauth-client-store";
import { requireAuth } from "@/lib/firebase/middleware";
import { partnerIssuer } from "@/lib/partner-apps/registry";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("DeveloperOAuthAppsApi");

function getOidcEndpoints() {
  let issuer = "https://www.rearvy.com";
  try {
    issuer = partnerIssuer();
  } catch {
    issuer = "https://www.rearvy.com";
  }
  return {
    issuer,
    discovery_endpoint: `${issuer}/.well-known/openid-configuration`,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/api/oauth/token`,
    jwks_uri: `${issuer}/.well-known/jwks.json`,
    scopes_supported: ["openid", "email"],
    code_challenge_methods_supported: ["S256"],
  };
}

export async function GET(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  try {
    const apps = await listDeveloperOAuthClients(user.uid);
    return NextResponse.json({
      endpoints: getOidcEndpoints(),
      apps,
    });
  } catch (err) {
    log.error("Failed to load developer OAuth apps:", err);
    return NextResponse.json({ error: "Failed to load Rearvy Authentication apps" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  try {
    const body = await readJsonRecord(request);
    const result = await createDeveloperOAuthClient(user.uid, {
      name: body.name,
      redirectUris: body.redirect_uris ?? body.redirectUris,
      allowedOrigins: body.allowed_origins ?? body.allowedOrigins,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }

    return NextResponse.json(
      {
        app: result.app,
        client_secret: result.clientSecret,
      },
      { status: 201 }
    );
  } catch (err) {
    if (isRequestBodyError(err)) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    log.error("Failed to create developer OAuth app:", err);
    return NextResponse.json({ error: "Failed to create Rearvy Authentication app" }, { status: 500 });
  }
}

