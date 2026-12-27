import { NextRequest, NextResponse } from "next/server";

import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { AgentConversationError } from "@/lib/work/agent/agent-conversation";
import { AGENT_ATTACHMENT_MAX_BYTES } from "@/lib/work/agent/agent-attachments";
import { uploadAgentAttachment } from "@/lib/work/agent/agent-attachment-storage";

export const runtime = "nodejs";

const log = createServerLogger("WorkAgentAttachmentsApi");
const PRIVATE = { "Cache-Control": "private, no-store" };
// The form wrapper adds a little to the file itself.
const MAX_REQUEST_BYTES = AGENT_ATTACHMENT_MAX_BYTES + 256 * 1024;

/**
 * Stores one file in the signed-in owner's own agent folder and returns the
 * attachment record to send with the next message. Files are checked for type,
 * size and matching content before anything is written.
 */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`agent-upload:${auth.user.uid}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many uploads. Please try again shortly." },
      { status: 429, headers: { ...PRIVATE, ...chatRateLimitHeaders(rate) } }
    );
  }

  try {
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > MAX_REQUEST_BYTES) {
      throw new AgentConversationError("That file is larger than 15 MB.", 413);
    }
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new AgentConversationError("Choose a file to attach.");
    }
    if (file.size > AGENT_ATTACHMENT_MAX_BYTES) {
      throw new AgentConversationError("That file is larger than 15 MB.", 413);
    }
    const attachment = await uploadAgentAttachment(auth.user.uid, {
      name: file.name,
      contentType: file.type,
      buffer: Buffer.from(await file.arrayBuffer()),
    });
    return NextResponse.json({ attachment }, { headers: PRIVATE });
  } catch (error) {
    if (error instanceof AgentConversationError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status, headers: PRIVATE }
      );
    }
    log.error("Failed to upload an agent attachment:", error);
    return NextResponse.json(
      { error: "Failed to upload that file." },
      { status: 500, headers: PRIVATE }
    );
  }
}
