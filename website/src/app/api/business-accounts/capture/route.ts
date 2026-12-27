import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { CAPTURE_NOTICE_VERSION, withCurrentNotice } from "@/lib/capture/policy";
import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { BusinessIdentityError } from "@/lib/business-accounts/ids";
import { businessAccountsFor } from "@/lib/business-accounts/runtime";
import { BusinessAccountsError } from "@/lib/business-accounts/service";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("BusinessCaptureApi");

function failure(error: unknown) {
  if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400 });
  if (error instanceof BusinessIdentityError) return NextResponse.json({ error: error.message }, { status: 400 });
  if (error instanceof BusinessAccountsError) return NextResponse.json({ error: error.message }, { status: error.status });
  log.error("Capture settings request failed:", error);
  return NextResponse.json({ error: "Unable to complete the request." }, { status: 500 });
}

/**
 * What the desktop app needs to decide whether it may capture: the business
 * policy and this person's own acknowledgement, pause and exclusions. The same
 * rule (`evaluateCapture`) is applied on the device.
 */
export async function GET(request: NextRequest) {
  const auth = await requireBusinessMember(request);
  if (auth.error) return auth.error;
  const { business, member } = auth.session;
  return NextResponse.json(
    {
      noticeVersion: CAPTURE_NOTICE_VERSION,
      business: withCurrentNotice(business.capture) ?? { enabled: false, noticeVersion: CAPTURE_NOTICE_VERSION, excludedApps: [] },
      person: member.capture ?? { acknowledgedNoticeVersion: null },
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

/**
 * Body { action, ... }:
 *  - setPolicy { enabled, excludedApps? }       owner only
 *  - acknowledge                                the signed-in person
 *  - pause { minutes } / resume                 the signed-in person
 *  - setExcludedApps { apps }                   the signed-in person
 */
export async function POST(request: NextRequest) {
  const auth = await requireBusinessMember(request);
  if (auth.error) return auth.error;
  const { session } = auth;
  const accounts = businessAccountsFor(session.member.id);

  try {
    const body = await readJsonRecord(request);
    switch (body.action) {
      case "setPolicy":
        if (session.role !== "owner") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        return NextResponse.json({
          business: await accounts.setCapturePolicy(session.businessId, {
            enabled: body.enabled,
            excludedApps: body.excludedApps,
          }),
        });
      case "acknowledge":
        return NextResponse.json({ person: await accounts.acknowledgeCaptureNotice(session.businessId, session.member.id) });
      case "pause":
        return NextResponse.json({ person: await accounts.setCapturePause(session.businessId, session.member.id, body.minutes) });
      case "resume":
        return NextResponse.json({ person: await accounts.setCapturePause(session.businessId, session.member.id, null) });
      case "setExcludedApps":
        return NextResponse.json({
          person: await accounts.setPersonExcludedApps(session.businessId, session.member.id, body.apps),
        });
      default:
        return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
  } catch (error) {
    return failure(error);
  }
}
