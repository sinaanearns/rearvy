import { NextRequest, NextResponse } from "next/server";

import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("BusinessAuditApi");

const MAX_EVENTS = 100;

/** Plain-language names for the actions people will see in the trail. */
const LABELS: Record<string, string> = {
  "business.create": "Business created",
  "invite.issue": "Invite created",
  "invite.accept": "Invite accepted",
  "invite.revoke": "Invite revoked",
  "member.disable": "Person disabled",
  "member.enable": "Person enabled",
  "caps.set": "Spending limit changed",
  "capture.enable": "Work learning turned on",
  "capture.disable": "Work learning turned off",
  "capture.acknowledge": "Work learning notice acknowledged",
  "capture.pause": "Work learning paused",
  "capture.resume": "Work learning resumed",
  "assistant.create": "Assistant created",
  "assistant.name": "Assistant named",
  "assistant.reassign": "Assistant reassigned",
  "assistant.share": "Assistant shared",
  "assistant.unshare": "Person removed from an assistant",
  "assistant.archive": "Assistant archived",
  "assistant.restore": "Assistant restored",
  "assistant.delete": "Assistant deleted",
  "assistant.combine": "Assistants combined",
  "assistant.caps": "Assistant limit changed",
  "number.rent": "Phone number rented",
  "number.release": "Phone number released",
  "number.assign": "Phone number assigned",
  "number.unpaid": "Phone number rental could not be paid",
  "call.placed": "Call placed",
  "call.refused": "Call refused by the rules",
  "call.capped": "Call stopped by a spending limit",
  "call.failed": "Call could not be placed",
  "call.approval_requested": "Call waiting for approval",
  "call.approved": "Call approved",
  "call.rejected": "Call rejected",
  "sms.sent": "Text sent",
  "sms.refused": "Text refused by the rules",
};

function label(action: string): string {
  if (LABELS[action]) return LABELS[action];
  if (action.startsWith("assistant.knowledge.")) return "Assistant knowledge edited";
  return action.replace(/[._]/g, " ");
}

/**
 * What has happened in this business, in plain language. The owner sees the whole
 * business; an employee sees only what they did themselves. No raw data is shown:
 * only what happened, who did it and when.
 */
export async function GET(request: NextRequest) {
  const auth = await requireBusinessMember(request);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const collection = adminDb.collection(COLLECTIONS.AUDIT_LOGS);
    const snapshot =
      session.role === "owner"
        ? await collection.where("metadata.businessId", "==", session.businessId).limit(300).get()
        : await collection.where("userId", "==", session.member.id).limit(300).get();

    const events = snapshot.docs
      .map((doc) => doc.data() as { action?: string; userId?: string; timestamp?: string; resourceId?: string; category?: string })
      // Only business activity; an employee's own events also include nothing outside their business.
      .filter((event) => event.category === "business_accounts" || event.category === "phone" || event.category === "platform")
      .sort((a, b) => Date.parse(b.timestamp ?? "") - Date.parse(a.timestamp ?? ""))
      .slice(0, MAX_EVENTS)
      .map((event) => ({
        when: event.timestamp ?? "",
        what: label(event.action ?? ""),
        by: event.userId && event.userId.startsWith(`${session.businessId}__`) ? event.userId.split("__")[1] : event.userId === "platform-admin" ? "Rearvy" : event.userId === "invite-accept" ? "New member" : "System",
      }));
    return NextResponse.json({ events }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    log.error("Loading the audit trail failed:", error);
    return NextResponse.json({ error: "Unable to load activity." }, { status: 500 });
  }
}
