import "server-only";

import {
  findEnabledOAuthClientByClientId,
  verifyOAuthClientSecret,
} from "@/lib/developer/oauth-client-store";
import { partnerApps } from "./registry";
import { PartnerError, validClientSecret, type OidcClientApp } from "./store";

export async function resolveOidcClientForAuthorize(
  clientId: string,
  redirectUri: string
): Promise<OidcClientApp | null> {
  const staticApp = partnerApps().find(
    (app) => app.enabled && app.clientId === clientId && app.redirectUri === redirectUri
  );
  if (staticApp) {
    return staticApp;
  }

  const devClient = await findEnabledOAuthClientByClientId(clientId);
  if (!devClient || !devClient.redirect_uris.includes(redirectUri)) {
    return null;
  }

  return {
    id: `oauth_${devClient.id}`,
    name: devClient.name,
    clientId: devClient.client_id,
    subjectSalt: devClient.subject_salt,
  };
}

export async function authenticateOidcClientForToken(
  clientId: string,
  clientSecret: string,
  redirectUri: string
): Promise<OidcClientApp> {
  const staticApp = partnerApps().find((app) => app.enabled && app.clientId === clientId);
  if (staticApp) {
    if (!validClientSecret(staticApp, clientSecret)) {
      throw new PartnerError(401, "invalid_client");
    }
    if (staticApp.redirectUri !== redirectUri) {
      throw new PartnerError(400, "invalid_grant");
    }
    return staticApp;
  }

  const devClient = await findEnabledOAuthClientByClientId(clientId);
  if (!devClient || !verifyOAuthClientSecret(devClient, clientSecret)) {
    throw new PartnerError(401, "invalid_client");
  }
  if (!devClient.redirect_uris.includes(redirectUri)) {
    throw new PartnerError(400, "invalid_grant");
  }

  return {
    id: `oauth_${devClient.id}`,
    name: devClient.name,
    clientId: devClient.client_id,
    subjectSalt: devClient.subject_salt,
  };
}

