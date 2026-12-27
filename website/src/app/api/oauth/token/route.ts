import { createHash } from "node:crypto";
import { z } from "zod";

import { opaqueSecret } from "@/lib/partner-apps/contracts";
import { failure, formBody, json, limit } from "@/lib/partner-apps/http";
import { authenticateOidcClientForToken } from "@/lib/partner-apps/oidc-clients";
import { partnerIssuer } from "@/lib/partner-apps/registry";
import { ID_TOKEN_TTL_SECONDS, loadSigningKeys, signIdToken } from "@/lib/partner-apps/signing";
import { exchangeAuthorization, newSecret } from "@/lib/partner-apps/store";

export const runtime = "nodejs";

const parameters = z.object({
  client_id: z.string().max(128),
  client_secret: z.string().max(512),
  grant_type: z.literal("authorization_code"),
  code: opaqueSecret,
  code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
  redirect_uri: z.string().max(2048),
});

export async function POST(request: Request) {
  try {
    const form = parameters.parse(await formBody(request));
    const app = await authenticateOidcClientForToken(form.client_id, form.client_secret, form.redirect_uri);
    await limit("token", app.id);
    const keys = await loadSigningKeys();
    const result = await exchangeAuthorization(
      app, form.code, form.redirect_uri, createHash("sha256").update(form.code_verifier).digest("base64url"),
    );
    // An opaque access token satisfies the OIDC response contract. It has no Rearvy API scopes.
    const accessToken = newSecret();
    const idToken = await signIdToken(keys, {
      issuer: partnerIssuer(), audience: app.clientId, ...result, accessToken,
    });
    return json({
      id_token: idToken, access_token: accessToken, token_type: "Bearer",
      expires_in: ID_TOKEN_TTL_SECONDS, scope: "openid email",
    });
  } catch (error) { return failure(error); }
}
