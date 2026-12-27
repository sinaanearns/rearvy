import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { KILL_SWITCH_OFF, createKillSwitch, type KillSwitchState, type KillSwitchStore } from "./kill-switch";

const store: KillSwitchStore = {
  async read() {
    const snapshot = await adminDb.collection(COLLECTIONS.PLATFORM_SETTINGS).doc("kill_switch").get();
    const data = snapshot.data() as Partial<KillSwitchState> | undefined;
    if (!data) return KILL_SWITCH_OFF;
    return {
      paused: data.paused === true,
      reason: typeof data.reason === "string" ? data.reason : "",
      changedAt: typeof data.changedAt === "string" ? data.changedAt : null,
    };
  },
  async write(state) {
    await adminDb.collection(COLLECTIONS.PLATFORM_SETTINGS).doc("kill_switch").set(state);
  },
};

/** The platform kill switch, shared by every paid action in this server process (cached for a few seconds). */
export const platformKillSwitch = createKillSwitch({ store });
