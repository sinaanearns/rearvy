import { serviceAudienceAllows } from "@/lib/rearvy-connectors/services/service-audience";
import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { createServerLogger } from "@/lib/server-logger";
import { writeAuditEvent } from "@/lib/audit/writer";
import {
  checkPublicApiRateLimit,
  publicApiRateLimitHeaders,
} from "@/lib/developer/public-api-rate-limit";
import {
  requestServiceLinkStart,
  requestServiceLinkStatus,
  resolveServiceTarget,
} from "@/lib/rearvy-connectors/services/service-client";
import { assertPublicHttpsEndpoint } from "@/lib/rearvy-connectors/webhook-executor";
import {
  linkUrlBelongsToService,
  serviceRuntimeBlocker,
  serviceUserRef,
} from "@/lib/rearvy-connectors/services/service-runtime-state";
import {
  decryptServiceSecrets,
  getServiceEnablement,
  loadServiceListing,
  recordServiceAccountLink,
  serviceEndpointConfig,
} from "@/lib/rearvy-connectors/services/service-store";

export const runtime = "nodejs";

const log = createServerLogger("ServiceAccountLinkApi");

/**
 * Links a user's existing account at a service to their opaque Rearvy
 * reference.
 *
 * `start` asks the service, server to server, for a single-use sign-in link on
 * its own site. `verify` asks the service, server to server, whether the link
 * now exists. Nothing the browser brings back — a redirect, a query string, a
 * checkout confirmation — can mark an account linked or grant paid access;
 * only the service's signed answer to `verify` does.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ listingId: string }> }
) {
  try {
    const { user, error } = await requireAuth(request);
    if (error) return error;

    const rateLimit = await checkPublicApiRateLimit(`service-link:${user.uid}`, "write");
    if (!rateLimit.success) {
      return NextResponse.json(
        { error: `Too many linking attempts. Try again in ${rateLimit.retryAfterSeconds}s.` },
        { status: 429, headers: publicApiRateLimitHeaders(rateLimit) }
      );
    }

    const { listingId } = await params;
    const body = await readJsonRecord(request);
    const action = body.action;
    if (action !== "start" && action !== "verify") {
      return NextResponse.json({ error: "Unsupported linking action." }, { status: 400 });
    }

    const enablement = await getServiceEnablement(user.uid, listingId);
    if (!enablement || enablement.status !== "enabled") {
      return NextResponse.json({ error: "Enable this service before linking an account." }, { status: 409 });
    }

    const loaded = await loadServiceListing(listingId);
    const secrets = loaded ? decryptServiceSecrets(loaded.record) : null;
    if (
      !loaded ||
      serviceRuntimeBlocker(loaded.record) ||
      !secrets ||
      !(await serviceAudienceAllows(loaded.record, user.uid))
    ) {
      return NextResponse.json({ error: "This service is not available right now." }, { status: 404 });
    }

    const resolved = await resolveServiceTarget(serviceEndpointConfig(loaded, secrets));
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.failure.message }, { status: 502 });
    }
    const userRef = serviceUserRef(secrets.userRefSalt, user.uid);

    if (action === "start") {
      const returnUrl = `${request.nextUrl.origin}/apps?service=${encodeURIComponent(listingId)}&link=returned`;
      const outcome = await requestServiceLinkStart(resolved.target, { userRef, returnUrl });
      if (!outcome.ok) {
        return NextResponse.json({ error: outcome.failure.message }, { status: 502 });
      }

      const linkUrl = outcome.value.link_url;
      const serviceUrls = [loaded.record.url, loaded.record.integration?.endpoint_url ?? ""];
      if (!linkUrlBelongsToService(linkUrl, serviceUrls)) {
        log.warn("A service returned a link outside its own site.", { listingId });
        return NextResponse.json(
          { error: `${loaded.record.name} returned a sign-in link outside its own site, so Rearvy did not open it.` },
          { status: 502 }
        );
      }
      const safe = await assertPublicHttpsEndpoint(linkUrl);
      if (!safe.ok) {
        return NextResponse.json({ error: safe.reason }, { status: 502 });
      }

      await writeAuditEvent({
        userId: user.uid,
        category: "connector",
        action: "service_link_started",
        resourceId: listingId,
        metadata: {},
        severity: "low",
      });
      return NextResponse.json({ link_url: safe.url.toString(), expires_at: outcome.value.expires_at });
    }

    const status = await requestServiceLinkStatus(resolved.target, { userRef });
    if (!status.ok) {
      return NextResponse.json({ error: status.failure.message }, { status: 502 });
    }
    await recordServiceAccountLink({
      userId: user.uid,
      listingId,
      linked: status.value.linked,
      accountLabel: status.value.account_label,
    });
    await writeAuditEvent({
      userId: user.uid,
      category: "connector",
      action: status.value.linked ? "service_link_verified" : "service_link_not_found",
      resourceId: listingId,
      metadata: {},
      severity: "low",
    });
    return NextResponse.json({ linked: status.value.linked, account_label: status.value.account_label });
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    log.error("Unable to link a service account:", error);
    return NextResponse.json({ error: "Unable to link this account." }, { status: 500 });
  }
}
