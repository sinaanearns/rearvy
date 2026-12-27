import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { normalizeEmail } from "@/lib/outreach/suppression";
import type { SuppressionGateway } from "./services-types";

/**
 * Firestore-backed view of the deployment-wide outreach suppression list, for
 * use inside automation runs. Reads the same collection the public unsubscribe
 * route and bounce feeds write to, so an automation can never bypass an opt-out.
 */
export function createSuppressionGateway(db: Firestore, userId: string): SuppressionGateway {
  return {
    async check(emails, campaignTag) {
      const addresses = Array.from(new Set(emails.map(normalizeEmail).filter(Boolean)));
      if (addresses.length === 0) return emails.map(() => false);
      const campaignId = /^[A-Za-z0-9_-]{1,80}$/.test(campaignTag) ? campaignTag : "outreach";

      const snapshot = await db
        .collection(COLLECTIONS.OUTREACH_SUPPRESSION)
        .where("email", "in", addresses)
        .limit(10 * addresses.length)
        .get();

      // A mismatched user_id on an entry only matters for campaign-scoped
      // entries; global opt-outs (campaign_tag "*") apply to everyone, because
      // the recipient's decision to opt out is theirs, not an owner's.
      const suppressed = new Set<string>();
      for (const doc of snapshot.docs) {
        const data = doc.data() as { email?: unknown; campaign_tag?: unknown; user_id?: unknown };
        if (typeof data.email !== "string") continue;
        const email = normalizeEmail(data.email);
        const tag = typeof data.campaign_tag === "string" ? data.campaign_tag : "";
        if (tag === "*") {
          suppressed.add(email);
        } else if (tag === campaignId || (typeof data.user_id === "string" && data.user_id === userId)) {
          suppressed.add(email);
        }
      }
      return emails.map((raw) => suppressed.has(normalizeEmail(raw)));
    },
  };
}
