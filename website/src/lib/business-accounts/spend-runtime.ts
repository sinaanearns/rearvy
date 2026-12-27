import { adminDb } from "@/lib/firebase/admin";
import { withKillSwitch } from "@/lib/platform/kill-switch";
import { platformKillSwitch } from "@/lib/platform/kill-switch-runtime";
import { sendOwnerAlert } from "./owner-alert-runtime";
import { withOwnerAlerts } from "./owner-alerts";
import { businessStore } from "./runtime";
import { createSpendGuard } from "./usage";
import { createFirestoreUsageStore } from "./usage-firestore-store";

/**
 * The spend guard every paid action goes through, wired to Firestore: it checks
 * the owner's caps and the platform ceiling, records the spend atomically, and
 * alerts the owner (once per level per month) at 80% and 100%, in the app and on their linked chat channels.
 */
export function createAlertingSpendGuard() {
  const store = businessStore();
  // The platform kill switch sits in front of everything, so a pause stops every paid action.
  const guard = withKillSwitch(createSpendGuard({ store: createFirestoreUsageStore(adminDb) }), platformKillSwitch);
  return withOwnerAlerts(
    guard,
    {
      findOwnerUid: async (businessId) => {
        const members = await store.listMembers(businessId);
        return members.find((member) => member.role === "owner" && member.status === "active")?.uid || null;
      },
      // Spending limits matter enough to reach the owner on their phone too.
      createAlert: (input) => sendOwnerAlert({ ...input, toChannels: true }),
    },
    (businessId) => store.getBusiness(businessId)
  );
}
