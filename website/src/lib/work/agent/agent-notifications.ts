import type { Firestore } from "firebase-admin/firestore";

import { createAssistantAlertRecord, type AssistantAlertRecord } from "@/lib/assistant-alerts-store";
import type { WorkMission } from "@/lib/firebase/schema";
import { redactSensitiveMemoryText } from "@/lib/sensitive-memory";
import { createServerLogger } from "@/lib/server-logger";
import type { WorkMissionCycle } from "../mission-runtime-contracts";
import { toUserFacingError } from "../user-facing-error";
import { notifyLinkedChannels } from "./agent-channel-notify";

const log = createServerLogger("WorkAgentNotifications");

/** Alerts complement the conversation; cycle records remain the source of truth. */
export async function notifyAgentCycle(
  db: Firestore,
  mission: WorkMission,
  cycle: WorkMissionCycle,
  options?: { deliverPush?: (alert: AssistantAlertRecord) => Promise<void> }
) {
  if (
    cycle.user_id !== mission.user_id ||
    cycle.tenant_id !== mission.tenant_id ||
    cycle.mission_id !== mission.id ||
    !["completed", "failed", "awaiting_action_approval"].includes(cycle.status)
  ) return;
  const summary = redactSensitiveMemoryText(
    toUserFacingError(cycle.summary || cycle.error || "A task cycle changed state.")
  ).slice(0, 220);
  try {
    await createAssistantAlertRecord({
      db,
      userId: mission.user_id,
      title: redactSensitiveMemoryText(`Rearvy: ${mission.title}`).slice(0, 120),
      summary,
      messageText: summary,
      severity: cycle.status === "completed" ? "success" : "warning",
      source: "work-agent",
      idempotencyKey: `${cycle.id}:${cycle.status}`,
      deliverPush: options?.deliverPush ?? (process.env.NODE_ENV === "test" ? async () => {} : undefined),
    });
  } catch (error) {
    // Notification delivery cannot change the already recorded task outcome.
    log.warn("Could not notify task cycle:", error);
  }
  // The same moments, on the chat apps the owner has linked. Never throws.
  await notifyLinkedChannels(db, mission, cycle);
}
