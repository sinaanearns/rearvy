import { randomUUID } from "node:crypto";

import { sendOwnerAlert } from "@/lib/business-accounts/owner-alert-runtime";
import { businessStore } from "@/lib/business-accounts/runtime";
import { writeAuditEvent } from "@/lib/audit/writer";
import { createAlertingSpendGuard } from "@/lib/business-accounts/spend-runtime";
import { adminDb } from "@/lib/firebase/admin";
import { createCallApprovals } from "./approvals";
import { createContacts } from "./contacts";
import { createFirestoreCallRequestStore, createFirestoreContactStore, createFirestoreNumberStore } from "./firestore-stores";
import { createNumbers } from "./numbers";
import { createPlivoProvider } from "./plivo";
import { createSmsService } from "./sms";
import type { PhoneProvider, SmsProvider } from "./provider";
import { createPhoneService } from "./service";

export class PhoneNotConfiguredError extends Error {
  constructor() {
    super("Phone calling is not set up on this deployment yet.");
    this.name = "PhoneNotConfiguredError";
  }
}

/** The carrier, from the deployment's environment. Absent credentials mean phone calling is off, not broken. */
export function phoneProviderFromEnv(env: Record<string, string | undefined> = process.env): PhoneProvider & SmsProvider {
  const authId = env.PLIVO_AUTH_ID?.trim();
  const authToken = env.PLIVO_AUTH_TOKEN?.trim();
  if (!authId || !authToken) throw new PhoneNotConfiguredError();
  return createPlivoProvider({ authId, authToken });
}

/** The phone services for one signed-in member. Every action is audited under that member. */
export function phoneServicesFor(actorMemberId: string) {
  const provider = phoneProviderFromEnv();
  const spend = createAlertingSpendGuard();
  const audit = async (event: { action: string; resourceId: string; metadata?: Record<string, unknown> }) => {
    await writeAuditEvent({
      userId: actorMemberId,
      category: "phone",
      action: event.action,
      resourceId: event.resourceId,
      metadata: event.metadata,
      severity: "medium",
    });
  };

  const phone = createPhoneService({ provider, spend, audit });
  return {
    phone,
    sms: createSmsService({ provider, spend, audit }),
    numbers: createNumbers({ provider, store: createFirestoreNumberStore(adminDb), spend, audit }),
    contacts: createContacts({ store: createFirestoreContactStore(adminDb) }),
    approvals: createCallApprovals({
      store: createFirestoreCallRequestStore(adminDb),
      placeCall: (input) => phone.placeOutboundCall(input),
      audit,
      newId: () => randomUUID(),
      // The owner is alerted once per queued call: in the app and on their linked chat channels.
      notifyOwner: async (record) => {
        const members = await businessStore().listMembers(record.businessId);
        const ownerUid = members.find((member) => member.role === "owner" && member.status === "active")?.uid;
        if (!ownerUid) return;
        await sendOwnerAlert({
          userId: ownerUid,
          title: "A call is waiting for your approval",
          summary: `${record.purpose === "marketing" ? "Sales call" : "Follow-up call"} to ${record.to}`,
          messageText: `Your assistant wants to call ${record.to}. Open the Phone page to approve or reject it. ${record.reasons.join(" ")}`,
          severity: "info",
          source: "call-approval",
          idempotencyKey: record.id,
          // A call waiting for approval needs the owner, wherever they are.
          toChannels: true,
        });
      },
    }),
  };
}
