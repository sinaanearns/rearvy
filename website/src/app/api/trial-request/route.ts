import { NextRequest, NextResponse } from "next/server";

import { anonymousRateLimitKey } from "@/lib/developer/api-auth";
import { isResendConfigured, sendResendEmail } from "@/lib/email/resend";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { buildTrialEmail, parseTrialRequest, TrialRateLimiter } from "@/lib/leads/trial-request";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("TrialRequestApi");
const NO_STORE = { "Cache-Control": "private, no-store" };
const RECIPIENT = process.env.TRIAL_REQUEST_RECIPIENT || "developer@example.com";
const SENDER = process.env.RESEND_SENDER || "Rearvy <onboarding@resend.dev>";
const limiter = new TrialRateLimiter();

/**
 * Public homepage form: business name, business email and phone, mailed to the
 * Rearvy team. The request is saved first so a mail outage never loses a lead.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await readJsonRecord(request);
    // A hidden field real visitors never fill in; bots do. Pretend success.
    if (typeof body.website === "string" && body.website.trim()) {
      return NextResponse.json({ success: true }, { headers: NO_STORE });
    }

    if (!limiter.allow(anonymousRateLimitKey(request))) {
      return NextResponse.json(
        { error: "Too many requests. Please try again later." },
        { status: 429, headers: NO_STORE }
      );
    }

    const parsed = parseTrialRequest(body);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error, field: parsed.field }, { status: 400, headers: NO_STORE });
    }

    let saved = false;
    try {
      await adminDb.collection(COLLECTIONS.BUSINESS_REGISTRATIONS).add({
        ...parsed.value,
        source: "homepage-poster",
        status: "new",
        submittedAt: new Date().toISOString(),
      });
      saved = true;
    } catch (error) {
      log.error("Could not save the trial request:", error);
    }

    let emailed = false;
    const apiKey = process.env.RESEND_API_KEY || "";
    if (isResendConfigured({ apiKey, from: SENDER })) {
      try {
        const mail = buildTrialEmail(parsed.value);
        await sendResendEmail({ apiKey, from: SENDER, to: RECIPIENT, replyTo: parsed.value.email, ...mail });
        emailed = true;
      } catch (error) {
        log.warn("Trial request email failed:", error);
      }
    } else {
      log.warn("RESEND_API_KEY is not set; the trial request was not emailed.");
    }

    if (!saved && !emailed) {
      return NextResponse.json(
        { error: "We could not send your request. Please email us directly." },
        { status: 502, headers: NO_STORE }
      );
    }
    return NextResponse.json({ success: true }, { headers: NO_STORE });
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: NO_STORE });
    }
    log.error("Trial request failed:", error);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500, headers: NO_STORE });
  }
}
