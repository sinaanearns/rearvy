import { NextRequest, NextResponse } from "next/server";
import { createServerLogger } from "@/lib/server-logger";
import {
  addSuppression,
  isSuppressionReason,
  normalizeEmail,
  type SuppressionReason,
} from "@/lib/outreach/suppression";

const log = createServerLogger("OutreachUnsubscribeApi");

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const CAMPAIGN_TAG_RE = /^[A-Za-z0-9_-]{1,80}$/;

function page(title: string, body: string, status = 200) {
  // One-click GETs from email clients expect a plain, embeddable response —
  // never a redirect with open-parameter risk, never cacheable.
  return new NextResponse(
    `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${title}</title>
<style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#0b0d18;color:#e7e9f5}main{max-width:34rem;padding:2rem;text-align:center}h1{font-size:1.4rem;margin:0 0 .75rem}p{line-height:1.6;color:#a9aecb}</style>
</head>
<body><main><h1>${title}</h1><p>${body}</p></main></body>
</html>`,
    {
      status,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    }
  );
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

async function suppress(params: {
  email: string;
  campaignTag: string;
  reason: SuppressionReason;
  userId: string | null;
}) {
  // Campaign-level removal is accompanied by a global entry: one opt-out
  // removes the address from every current and future campaign.
  await addSuppression({ email: params.email, campaignTag: params.campaignTag, reason: params.reason, userId: params.userId });
  await addSuppression({ email: params.email, campaignTag: "*", reason: params.reason, userId: params.userId });
}

type UnsubscribeParams = {
  email: string;
  campaignTag: string;
  reason: SuppressionReason;
  userId: string | null;
  error: string | null;
};

function readUnsubscribeParams(searchParams: URLSearchParams): UnsubscribeParams {
  const email = normalizeEmail(searchParams.get("email"));
  const rawCampaign = (searchParams.get("campaignTag") || searchParams.get("campaign") || "").trim();
  const rawReason = searchParams.get("reason");
  const userId = (searchParams.get("userId") || "").trim() || null;

  const error = !EMAIL_RE.test(email)
    ? "That link is missing a valid email address."
    : rawCampaign && !CAMPAIGN_TAG_RE.test(rawCampaign)
      ? "That link names an unknown campaign."
      : rawReason && !isSuppressionReason(rawReason)
        ? null // Unknown reasons fall back to 'unsubscribe' below; do not block the opt-out.
        : null;

  return {
    email,
    campaignTag: CAMPAIGN_TAG_RE.test(rawCampaign) ? rawCampaign : "outreach",
    reason: isSuppressionReason(rawReason) ? rawReason : "unsubscribe",
    userId,
    error,
  };
}

export async function GET(request: NextRequest) {
  try {
    const params = readUnsubscribeParams(request.nextUrl.searchParams);
    if (params.error) {
      log.warn("Rejected unsubscribe request:", params.error);
      return page("We could not process that", escapeHtml(params.error), 400);
    }
    await suppress(params);
    return page(
      "You are opted out",
      `<strong>${escapeHtml(params.email)}</strong> has been removed from every Rearvy outreach list. No further notes will be sent. Sorry for the interruption.`
    );
  } catch (error) {
    log.error("Failed to record unsubscribe:", error);
    return page("Something went wrong", "We could not record the opt-out. Please reply to the email instead and it will be handled.", 500);
  }
}

export async function POST(request: NextRequest) {
  // JSON entry point for bounce/complaint feeds: Resend-style webhooks forward
  // { type, data: { to, campaign }, ... } and internal tooling can post directly.
  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const data = (body?.data ?? body ?? {}) as Record<string, unknown>;
    const email = normalizeEmail(data.to ?? data.email);
    if (!EMAIL_RE.test(email)) {
      return NextResponse.json({ error: "A valid 'to' or 'email' address is required." }, { status: 400, headers: { "cache-control": "no-store" } });
    }
    const campaignTag = typeof data.campaignTag === "string" && CAMPAIGN_TAG_RE.test(data.campaignTag.trim()) ? data.campaignTag.trim() : "outreach";
    const reason = isSuppressionReason(body?.type) ? body.type : isSuppressionReason(data.reason) ? data.reason : "bounce";
    await suppress({ email, campaignTag, reason, userId: null });
    return NextResponse.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    log.error("Failed to record suppression via POST:", error);
    return NextResponse.json({ error: "Failed to record suppression." }, { status: 500, headers: { "cache-control": "no-store" } });
  }
}
