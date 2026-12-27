import { NextResponse, type NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import {
  clearOAuthSessionCookies,
  getOAuthSessionUserId,
} from "@/lib/integrations/oauth-session";
import { exchangeStripeCode, persistStripeConnection } from "@/lib/integrations/stripe/client";
import { runStripeSync } from "@/lib/integrations/stripe/sync";
import { createServerLogger } from "@/lib/server-logger";
import { getAppOrigin } from "@/lib/utils/url";

export const runtime = "nodejs";

const log = createServerLogger("StripeCallbackApi");

function redirectToIntegrations(pathAndQuery: string, request: NextRequest) {
  const response = NextResponse.redirect(
    new URL(pathAndQuery, getAppOrigin(request)),
  );
  clearOAuthSessionCookies(response, "stripe_oauth");
  return response;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const oauthError = searchParams.get("error");

  if (oauthError) {
    return redirectToIntegrations(
      `/integrations?stripe=error&reason=${encodeURIComponent(oauthError)}`,
      request,
    );
  }
  if (!code) {
    return redirectToIntegrations("/integrations?stripe=error&reason=missing_code", request);
  }

  const cookieState = request.cookies.get("stripe_oauth_state")?.value;
  if (!state || !cookieState || state !== cookieState) {
    return redirectToIntegrations("/integrations?stripe=error&reason=invalid_state", request);
  }

  const userId = getOAuthSessionUserId(request, "stripe_oauth");
  if (!userId) {
    return redirectToIntegrations(
      "/integrations?stripe=error&reason=missing_oauth_session",
      request,
    );
  }

  try {
    const redirectUri = process.env.STRIPE_REDIRECT_URI;
    if (!redirectUri) {
      return redirectToIntegrations("/integrations?stripe=error&reason=config", request);
    }

    const config = await exchangeStripeCode(code, redirectUri);
    const integrationId = await persistStripeConnection(adminDb, userId, config);

    try {
      const { listStripeInvoices, listStripeCharges, listStripeSubscriptions } =
        await import("@/lib/integrations/stripe/client");
      const [invoices, charges, subscriptions] = await Promise.all([
        listStripeInvoices(config, 10),
        listStripeCharges(config, 10),
        listStripeSubscriptions(config, 10),
      ]);
      await runStripeSync(adminDb, userId, integrationId, config, {
        invoices,
        charges,
        subscriptions,
      });
    } catch (syncErr) {
      log.warn("Stripe sync failed during connect.", syncErr);
    }

    log.info("Stripe connected.", { userId, integrationId });
    return redirectToIntegrations("/integrations?stripe=connected", request);
  } catch (routeError) {
    log.error("Stripe callback failed.", routeError);
    return redirectToIntegrations(
      `/integrations?stripe=error&reason=${encodeURIComponent(
        routeError instanceof Error ? routeError.message : "unknown",
      )}`,
      request,
    );
  }
}
