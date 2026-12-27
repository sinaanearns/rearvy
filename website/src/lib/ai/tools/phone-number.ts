import { tool } from "ai";
import { z } from "zod";

import { BusinessIdentityError, memberDocumentId } from "@/lib/business-accounts/ids";
import { businessAccountsFor } from "@/lib/business-accounts/runtime";
import { BusinessAccountsError, normalizePhoneNumber, type MemberRecord } from "@/lib/business-accounts/service";
import { COLLECTIONS } from "@/lib/firebase/schema";
import type { ToolContext } from "../types";

/**
 * Saves a person's own phone number so Rearvy and their assistant can reach them. A business owner can name an
 * employee; everyone else saves their own. In chat the person approves the exact number before it is stored.
 */
export function setPhoneNumberTool(ctx: ToolContext) {
  return tool({
    description:
      "Save or change a person's own phone number (their mobile), or remove it. Use when the person says things like 'my number is +91 98765 43210' or, if they are the business owner, 'save Sam's number as +44 20 7946 0958'. The number must include its country code. Omit `person` for the person you are talking to; name an employee only when the owner asks. Pass an empty phone to remove a number. This is contact information only: it does not start a call or send a message.",
    needsApproval: async () => !ctx.missionId,
    inputSchema: z.object({
      phone: z.string().max(40).describe("The number with its country code, e.g. +91 98765 43210. Empty to remove it."),
      person: z.string().max(60).optional().describe("The employee's name, only when the business owner is setting someone else's number."),
    }),
    execute: async ({ phone, person }) => {
      try {
        const number = normalizePhoneNumber(phone);
        const tenant = ctx.tenant;

        if (!tenant || tenant.kind !== "business") {
          if (person) return { saved: false, error: "Only a business owner can set another person's number." };
          await ctx.adminDb.collection(COLLECTIONS.PROFILES).doc(ctx.userId).set({ phone: number }, { merge: true });
          return { saved: true, person: "you", phone: number, removed: number === null };
        }

        const members = ctx.adminDb.collection(COLLECTIONS.ACCOUNT_MEMBERS);
        const ownSnapshot = await members.where("businessId", "==", tenant.tenantId).where("uid", "==", ctx.userId).limit(1).get();
        const actor = ownSnapshot.docs[0]?.data() as MemberRecord | undefined;
        if (!actor) return { saved: false, error: "Could not find your account in this business." };

        const targetId = person ? memberDocumentId(tenant.tenantId, person) : actor.id;
        const updated = await businessAccountsFor(actor.id).setMemberPhone({
          businessId: tenant.tenantId,
          memberId: targetId,
          phone: number,
          actorMemberId: actor.id,
        });
        return { saved: true, person: person ? updated.employeeName : "you", phone: updated.phone ?? null, removed: number === null };
      } catch (error) {
        if (error instanceof BusinessAccountsError || error instanceof BusinessIdentityError) {
          return { saved: false, error: error.message };
        }
        throw error;
      }
    },
  });
}
