import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import {
  AgentConversationError,
  buildAgentTimeline,
  listAgentStoredMessages,
  saveAgentUserMessage,
} from "@/lib/work/agent/agent-conversation";
import { normalizeAgentAttachments } from "@/lib/work/agent/agent-attachments";
import { ensureAgentProfile } from "@/lib/work/agent/agent-profile";
import {
  defaultCoworkerId,
  ensureDefaultCoworker,
  getCoworker,
} from "@/lib/work/coworkers/coworker-store";
import { answerAgentMessage } from "@/lib/work/agent/agent-reply-service";
import { listRecentMissionCycles } from "@/lib/work/mission-cycle-store";
import { getWorkMission, listWorkMissions } from "@/lib/work/mission-store";
import { workDisplayReads } from "@/lib/work/display-read-cache";
import { missionBelongsTo } from "@/lib/work/coworkers/coworker-status";
import { classifyAgentReplyFailure } from "@/lib/work/agent/agent-reply-failure";

export const runtime = "nodejs";
// A direct reply may run a few tool steps before it answers.
export const maxDuration = 120;

const log = createServerLogger("WorkAgentConversationApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

async function ownedContext(userId: string, coworkerId: string) {
  const isDefault = coworkerId === defaultCoworkerId(userId);
  const [messages, allMissions] = await Promise.all([
    listAgentStoredMessages(adminDb, userId, 60, isDefault ? undefined : coworkerId),
    listWorkMissions(adminDb, userId, 100, isDefault ? undefined : coworkerId),
  ]);
  const missions = allMissions.filter((mission) => missionBelongsTo(mission, coworkerId, isDefault));
  const cycles = await listRecentMissionCycles(adminDb, userId, 100, missions.map((mission) => mission.id));
  return { messages, missions, cycles };
}

const COWORKER_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,239}$/;

/**
 * Resolves which worker a request is about. No id means the owner's default
 * worker, so a client that predates the roster keeps working unchanged.
 */
async function resolveCoworker(userId: string, value: unknown) {
  if (value !== null && value !== undefined && value !== "") {
    if (typeof value !== "string" || !COWORKER_ID.test(value)) {
      throw new AgentConversationError("Invalid id.");
    }
    const coworker = await getCoworker(adminDb, userId, value);
    if (!coworker) throw new AgentConversationError("Not found.", 404);
    return coworker;
  }
  return ensureDefaultCoworker(adminDb, userId, { tenantId: userId });
}

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const coworker = await resolveCoworker(
      auth.user.uid,
      request.nextUrl.searchParams.get("coworkerId")
    );
    const context = await workDisplayReads.read(adminDb, auth.user.uid, ["conversation", coworker.id], () => ownedContext(auth.user.uid, coworker.id));
    return NextResponse.json({
      items: buildAgentTimeline(
        auth.user.uid,
        context.messages,
        context.missions,
        context.cycles,
        100,
        {
          coworkerId: coworker.id,
          // What was said and run before the roster existed belongs to the default worker.
          includeUnassigned: coworker.id === defaultCoworkerId(auth.user.uid),
        }
      ),
    }, { headers: PRIVATE });
  } catch (error) {
    if (error instanceof AgentConversationError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status, headers: PRIVATE }
      );
    }
    log.error("Failed to load agent conversation:", error);
    return NextResponse.json(
      { error: "Failed to load your agent conversation." },
      { status: 500, headers: PRIVATE }
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`agent:${auth.user.uid}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many messages. Please try again shortly." },
      { status: 429, headers: { ...PRIVATE, ...chatRateLimitHeaders(rate) } }
    );
  }

  try {
    const body = await readJsonRecord(request);
    const missionId = body.missionId;
    if (
      missionId !== null && missionId !== undefined &&
      (typeof missionId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,239}$/.test(missionId))
    ) throw new AgentConversationError("Invalid task id.");
    const mission = typeof missionId === "string"
      ? await getWorkMission(adminDb, auth.user.uid, missionId)
      : null;
    if (missionId && !mission) throw new AgentConversationError("Task not found.", 404);

    await ensureAgentProfile(adminDb, auth.user.uid);
    const coworker = await resolveCoworker(auth.user.uid, body.coworkerId);
    if (mission && mission.coworker_id && mission.coworker_id !== coworker.id) {
      throw new AgentConversationError("Task not found.", 404);
    }
    const userMessage = await saveAgentUserMessage(adminDb, auth.user.uid, {
      clientId: body.clientId,
      text: body.text,
      mission,
      coworkerId: coworker.id,
      attachments: normalizeAgentAttachments(auth.user.uid, body.attachments),
    });
    const outcome = await answerAgentMessage({
      db: adminDb,
      userId: auth.user.uid,
      userMessage,
      coworker,
      mission,
      respondDirectly: body.respondDirectly === true,
      // Picking Full access in the visible switch is the owner's consent;
      // like a mission, it only counts when sent explicitly.
      accessLevel: body.accessLevel === "full" && body.acknowledgeFullAccess === true ? "full" : "ask",
      // Closing the request (the Stop button) cancels the model call and discards the reply.
      signal: request.signal,
    });
    if (outcome.state === "pending") {
      return NextResponse.json(
        { message: userMessage, pending: true },
        { status: 202, headers: PRIVATE }
      );
    }
    return NextResponse.json({ message: userMessage, reply: outcome.reply }, { headers: PRIVATE });
  } catch (error) {
    if (request.signal.aborted) {
      // The owner stopped the reply. Their message stays saved and can be sent again.
      return NextResponse.json({ error: "Stopped.", code: "stopped" }, { status: 499, headers: PRIVATE });
    }
    if (error instanceof AgentConversationError || isRequestBodyError(error)) {
      return NextResponse.json(
        { error: error.message },
        { status: error instanceof AgentConversationError ? error.status : 400, headers: PRIVATE }
      );
    }
    const failure = classifyAgentReplyFailure(error);
    log.error(`Failed to answer agent message (${failure.kind}, ref ${failure.ref}): ${failure.detail}`, error);
    return NextResponse.json(
      { error: failure.message, code: failure.kind, ref: failure.ref },
      { status: 503, headers: PRIVATE }
    );
  }
}
