import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import {
  COLLECTIONS,
  type WorkChannelConnection,
  type WorkMission,
} from "@/lib/firebase/schema";
import { redactSensitiveMemoryText } from "@/lib/sensitive-memory";
import { createServerLogger } from "@/lib/server-logger";
import { listLinkedChannelConnections, sendOwnerChannelMessage } from "../channels";
import { normalizeMissionActionRequest } from "../mission-approval";
import type { WorkMissionCycle } from "../mission-runtime-contracts";
import { formatApprovalPrompt } from "./agent-channel-bridge";

const log = createServerLogger("AgentChannelNotify");

type Send = (db: Firestore, connection: WorkChannelConnection, text: string) => Promise<{ ok: boolean }>;

/**
 * What the owner should hear on a linked chat channel, if anything.
 *
 * Only two things reach a phone: an action waiting for their OK, and a task
 * finishing or failing for good. A continuous worker finishes a cycle every few
 * seconds, and that is not worth a buzz, so ordinary cycles stay in the app.
 */
async function messageFor(db: Firestore, mission: WorkMission, cycle: WorkMissionCycle) {
  if (cycle.status === "awaiting_action_approval" && cycle.approval_request_id) {
    const snapshot = await db.collection(COLLECTIONS.WORK_ACTION_REQUESTS).doc(cycle.approval_request_id).get();
    const data = snapshot.data();
    if (!snapshot.exists || !data) return null;
    const request = normalizeMissionActionRequest(snapshot.id, data);
    if (request.user_id !== mission.user_id || request.status !== "pending") return null;
    return { kind: `approval:${request.id}`, text: formatApprovalPrompt(request, mission.title) };
  }
  if ((mission.status === "completed" || mission.status === "failed") && (cycle.status === "completed" || cycle.status === "failed")) {
    const summary = redactSensitiveMemoryText(cycle.summary || cycle.error || "").slice(0, 600);
    const lead = mission.status === "completed" ? "Finished" : "Stopped with a problem";
    return { kind: `${mission.status}:${mission.id}`, text: `${lead}: ${mission.title.slice(0, 120)}${summary ? `\n${summary}` : ""}` };
  }
  return null;
}

/** Sends one notice per connection, once, however many times the cycle is reported. */
export async function notifyLinkedChannels(
  db: Firestore,
  mission: WorkMission,
  cycle: WorkMissionCycle,
  send: Send = sendOwnerChannelMessage
) {
  try {
    if (cycle.user_id !== mission.user_id || cycle.mission_id !== mission.id) return;
    const notice = await messageFor(db, mission, cycle);
    if (!notice) return;
    const connections = await listLinkedChannelConnections(db, mission.user_id);
    for (const connection of connections) {
      const id = `notice_${createHash("sha256").update(`${connection.id}\0${notice.kind}`).digest("hex")}`;
      const marker = db.collection(COLLECTIONS.WORK_CHANNEL_MESSAGES).doc(id);
      if ((await marker.get()).exists) continue;
      const now = new Date().toISOString();
      await marker.set({
        id,
        user_id: mission.user_id,
        connection_id: connection.id,
        provider: connection.provider,
        direction: "outbound",
        external_message_id: null,
        external_channel_id: connection.agent_link?.channel_id ?? null,
        sender_id: mission.user_id,
        text: "",
        payload: { ownerNotice: notice.kind },
        status: "queued",
        error: null,
        agent_event_id: null,
        created_at: now,
        updated_at: now,
      });
      await send(db, connection, notice.text);
    }
  } catch (error) {
    // A missed ping never changes a recorded outcome; the app still shows it.
    log.warn("Could not notify linked channels:", error);
  }
}
