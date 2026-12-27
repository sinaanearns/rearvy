import { NextRequest, NextResponse } from "next/server";

import { businessStore } from "@/lib/business-accounts/runtime";
import { adminDb } from "@/lib/firebase/admin";
import { createFirestoreContactStore, createFirestoreNumberStore } from "@/lib/phone/firestore-stores";
import { verifyPlivoSignature } from "@/lib/phone/plivo-signature";
import { handleInboundSms } from "@/lib/phone/sms";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("PlivoInboundSms");

function xmlEscape(value: string): string {
  return value.replace(/[<>&"']/g, (char) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[char] ?? char);
}

const e164 = (value: string) => (value.startsWith("+") ? value : `+${value}`);

/** The URL Plivo was given for this webhook, rebuilt from the configured public origin so a proxy cannot change it. */
function signedUrl(request: NextRequest): string {
  const origin = (process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin).replace(/\/$/, "");
  return `${origin}${request.nextUrl.pathname}${request.nextUrl.search}`;
}

/**
 * Inbound text messages from Plivo. Every request must carry a valid Plivo
 * signature, or it is refused before anything is read: otherwise anyone could
 * post a fake STOP and silently opt real customers out.
 *
 * STOP (and its synonyms) opts the sender out of all contact and is confirmed;
 * HELP explains who is texting. Other messages are acknowledged and left for the
 * assistant, which does not read inbound texts yet.
 */
export async function POST(request: NextRequest) {
  const authToken = process.env.PLIVO_AUTH_TOKEN?.trim() ?? "";
  const body = await request.text();
  const params = Object.fromEntries(new URLSearchParams(body));

  const valid = verifyPlivoSignature({
    authToken,
    method: "POST",
    url: signedUrl(request),
    nonce: request.headers.get("x-plivo-signature-v3-nonce"),
    signatureHeader: request.headers.get("x-plivo-signature-v3") ?? request.headers.get("x-plivo-signature-ma-v3"),
    params,
  });
  if (!valid) return new NextResponse("Forbidden", { status: 403 });

  try {
    const to = typeof params.To === "string" ? e164(params.To) : "";
    const from = typeof params.From === "string" ? e164(params.From) : "";
    const text = typeof params.Text === "string" ? params.Text : "";

    const owned = to ? await createFirestoreNumberStore(adminDb).get(to) : null;
    const business = owned && owned.status === "active" ? await businessStore().getBusiness(owned.businessId) : null;
    if (!owned || !business) return xml("");

    const result = await handleInboundSms({
      store: createFirestoreContactStore(adminDb),
      businessId: business.id,
      businessName: business.name,
      from,
      body: text,
    });
    return xml(result.reply ? `<Message src="${xmlEscape(to.replace(/^\+/, ""))}" dst="${xmlEscape(from.replace(/^\+/, ""))}">${xmlEscape(result.reply)}</Message>` : "");
  } catch (error) {
    log.error("Inbound SMS handling failed:", error);
    // Plivo retries on errors; an empty reply is safer than a retry storm for a text we could not handle.
    return xml("");
  }
}

function xml(inner: string) {
  return new NextResponse(`<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`, {
    headers: { "Content-Type": "text/xml" },
  });
}
