import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { checkChatRateLimit } from "@/lib/chat/rate-limit";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { saveMemoryRecord } from "@/lib/memory-store";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("MemoriesApi");
const MAX_MEMORY_CHARS = 1_000;

/**
 * Saves what the signed-in user typed as a long-term memory, when they press
 * Remember. It goes through the same checks as every other memory: credentials,
 * card numbers and task logs are refused, and a repeat only strengthens the
 * existing memory instead of duplicating it.
 */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`memory-save:${auth.user.uid}`);
  if (!rate.allowed) {
    return NextResponse.json({ error: "Too many saves. Please try again shortly." }, { status: 429 });
  }

  try {
    const body = await readJsonRecord(request);
    const content = typeof body.content === "string" ? body.content.trim() : "";
    if (!content) return NextResponse.json({ error: "Type what you want Rearvy to remember." }, { status: 422 });
    if (content.length > MAX_MEMORY_CHARS) {
      return NextResponse.json({ error: `Keep a memory under ${MAX_MEMORY_CHARS} characters.` }, { status: 422 });
    }
    const projectId = typeof body.projectId === "string" && body.projectId.trim() ? body.projectId.trim().slice(0, 200) : null;

    const result = await saveMemoryRecord({
      adminDb,
      userId: auth.user.uid,
      content,
      memoryType: "context",
      // The person asked for this one, so it counts for more than something picked up automatically.
      importance: 7,
      projectId,
    });
    return NextResponse.json({ id: result.id, created: result.created }, { status: result.created ? 201 : 200 });
  } catch (error) {
    if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400 });
    // These are refusals with a plain reason (credentials, task logs, empty), safe to show.
    if (error instanceof Error && /credential|task execution|required/i.test(error.message)) {
      return NextResponse.json({ error: error.message }, { status: 422 });
    }
    log.error("Failed to save a memory:", error);
    return NextResponse.json({ error: "Could not save that memory." }, { status: 500 });
  }
}
