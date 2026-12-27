import { z } from "zod";

import { authorizationRequest, browserSessionId, opaqueSecret } from "@/lib/partner-apps/contracts";
import { workspaceDocument } from "@/lib/partner-apps/desktop-workspace";
import { clientApp, enabledApp, failure, formBody, json, limit, noStore, readBody } from "@/lib/partner-apps/http";
import { resolveOidcClientForAuthorize } from "@/lib/partner-apps/oidc-clients";
import { partnerApps, partnerId, partnerIssuer } from "@/lib/partner-apps/registry";
import {
  activeLaunch, authenticatedUser, closeLaunch, disconnectPartner, exchangeLaunch,
  hasGrant, issueAuthorization, issueLaunch, PartnerError, revokeBrowserSession,
} from "@/lib/partner-apps/store";

export const runtime = "nodejs";
type Context = { params: Promise<{ action: string }> };
const appKey = z.object({ appId: partnerId });
const launchRequest = appKey.extend({
  sessionId: browserSessionId, consent: z.boolean(), desktop: z.boolean(),
});
const closeRequest = z.object({ launchId: opaqueSecret, closeSecret: opaqueSecret });
const clientCredentials = z.object({ clientId: z.string().max(128), clientSecret: z.string().max(512) });

export async function GET(request: Request, context: Context) {
  try {
    if ((await context.params).action !== "catalog") throw new PartnerError(404, "not_found");
    const user = await authenticatedUser(request);
    const apps = await Promise.all(partnerApps().filter((app) => app.enabled).map(async (app) => ({
      id: app.id, name: app.name, listingId: app.listingId, connected: await hasGrant(app, user.uid),
    })));
    return json({ apps });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request, context: Context) {
  const { action } = await context.params;
  try {
    if (action === "desktop" || action === "web") {
      const host = request.headers.get("host") ?? new URL(request.url).host;
      if (host !== new URL(partnerIssuer()).host) throw new PartnerError(403, "invalid_origin");
      if (action === "web" && request.headers.get("origin") !== partnerIssuer()) throw new PartnerError(403, "invalid_origin");
      const { appId, ticket } = appKey.extend({ ticket: opaqueSecret }).parse(await formBody(request));
      const app = enabledApp(appId);
      return workspaceDocument(app, await exchangeLaunch(app, ticket, action), action);
    }

    const body = JSON.parse(await readBody(request, "application/json"));
    if (action === "close") {
      const { launchId, closeSecret } = closeRequest.parse(body);
      if (await closeLaunch(launchId, closeSecret)) console.info("[partner-apps] launch closed");
      return json({});
    }
    if (action === "redeem" || action === "validate") {
      const { clientId, clientSecret } = clientCredentials.parse(body);
      const app = clientApp(clientId, clientSecret);
      if (action === "validate") {
        const { launchId } = z.object({ launchId: opaqueSecret }).parse(body);
        await activeLaunch(app, launchId);
        return json({ active: true });
      }
      const { ticket, origin } = z.object({ ticket: opaqueSecret, origin: z.string().max(2048) }).parse(body);
      if (origin !== new URL(app.embedUrl).origin) throw new PartnerError(403, "invalid_origin");
      await limit("redeem", app.id);
      const { identity, launchId, expires } = await exchangeLaunch(app, ticket, "embed");
      console.info("[partner-apps] launch redeemed", app.id);
      return json({ identity, launchId, expires });
    }

    const user = await authenticatedUser(request);
    await limit(action, user.uid);
    switch (action) {
      case "launch": {
        const { appId, sessionId, consent, desktop } = launchRequest.parse(body);
        const app = enabledApp(appId);
        const launch = await issueLaunch(app, user, sessionId, consent, desktop);
        return json(launch);
      }
      case "disconnect": {
        const { appId } = appKey.parse(body);
        await disconnectPartner(enabledApp(appId), user.uid);
        console.info("[partner-apps] grant revoked", appId);
        return json({});
      }
      case "sign-out": {
        const { sessionId } = z.object({ sessionId: browserSessionId }).parse(body);
        await revokeBrowserSession(user.uid, sessionId);
        return json({});
      }
      case "authorize": {
        const query = authorizationRequest.parse(body);
        const app = await resolveOidcClientForAuthorize(query.client_id, query.redirect_uri);
        if (!app) throw new PartnerError(400, "invalid_request");
        const code = await issueAuthorization(app, user, query);
        const redirect = new URL(query.redirect_uri);
        redirect.searchParams.set("code", code);
        redirect.searchParams.set("state", query.state);
        redirect.searchParams.set("iss", partnerIssuer());
        return json({ redirect: redirect.toString() });
      }
      default:
        throw new PartnerError(404, "not_found");
    }
  } catch (error) {
    if (error instanceof PartnerError && ["launch", "web", "desktop", "redeem"].includes(action)) {
      console.warn("[partner-apps] request refused", action, error.code);
    }
    const response = failure(error);
    if (action !== "web" && action !== "desktop") return response;
    const ancestors = action === "web" ? "'self'" : "'none'";
    return new Response("The workspace could not open. Close it and try again from Apps.", {
      status: response.status,
      headers: {
        ...noStore,
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Security-Policy": "default-src 'none'; frame-ancestors " + ancestors,
        "X-Frame-Options": action === "web" ? "SAMEORIGIN" : "DENY",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
}
