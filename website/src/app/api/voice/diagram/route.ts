import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { aiCompletionService } from "@/lib/ai/model-router";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { checkChatRateLimit, chatRateLimitHeaders } from "@/lib/chat/rate-limit";
import { createServerLogger } from "@/lib/server-logger";
import { adminDb } from "@/lib/firebase/admin";
import { recordAiActivities } from "@/lib/activity/ai-activity-store";
import { performWebSearch } from "@/lib/ai/tools/web";
import type { ChatTurn, GenerateText } from "@/lib/voice/notch/screen-pipeline";
import { generateDiagramSpec } from "@/lib/voice/notch/diagram-generate";

export const runtime = "nodejs";

const log = createServerLogger("VoiceDiagramApi");
const NO_STORE = { "Cache-Control": "no-store" };
const MAX_REQUEST_CHARS = 600;

/**
 * Makes the diagram Maria draws over the desktop. The model returns boxes and connections as data; the layout is
 * computed in the browser. Nothing is saved except a line in the activity history.
 */
export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  let text: string;
  let history: ChatTurn[] = [];
  try {
    const body = await readJsonRecord(request);
    text = typeof body.request === "string" ? body.request.trim() : "";
    history = (Array.isArray(body.history) ? body.history : [])
      .slice(-8)
      .flatMap((turn: unknown): ChatTurn[] => {
        const record = turn && typeof turn === "object" ? (turn as Record<string, unknown>) : null;
        const line = typeof record?.text === "string" ? record.text.trim().slice(0, 600) : "";
        return line && (record?.role === "user" || record?.role === "assistant") ? [{ role: record.role, text: line }] : [];
      });
  } catch (err) {
    const message = isRequestBodyError(err) || err instanceof Error ? err.message : "Invalid request.";
    return NextResponse.json({ error: message }, { status: 400, headers: NO_STORE });
  }
  if (!text || text.length > MAX_REQUEST_CHARS) {
    return NextResponse.json({ error: `A request of 1 to ${MAX_REQUEST_CHARS} characters is required.` }, { status: 400, headers: NO_STORE });
  }

  const rateLimit = await checkChatRateLimit(user.uid);
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: "Too many requests. Please try again shortly." }, { status: 429, headers: { ...chatRateLimitHeaders(rateLimit), ...NO_STORE } });
  }

  let allowanceMessage = "";
  try {
    const spec = await generateDiagramSpec({
      generate: ((options) => aiCompletionService.generateText(options as Parameters<typeof aiCompletionService.generateText>[0])) as GenerateText,
      search: async (query) => {
        const found = await performWebSearch(query, 5);
        return found.ok ? found.results.map((hit) => ({ title: hit.title, snippet: hit.snippet })) : [];
      },
      request: text,
      history,
      userId: user.uid,
      onFail: (reason) => {
        log.warn(`Diagram ${reason}`);
        if (/allowance/i.test(reason)) allowanceMessage = "You've reached today's free AI allowance, so I can't draw right now. It resets daily.";
      },
    });
    if (!spec) {
      log.warn("Diagram produced nothing");
      if (allowanceMessage) return NextResponse.json({ error: allowanceMessage }, { status: 429, headers: NO_STORE });
      return NextResponse.json({ error: "Maria could not make a diagram right now." }, { status: 502, headers: NO_STORE });
    }
    void recordAiActivities(adminDb, user.uid, [
      { kind: "screen", title: "Drew a diagram on your desktop", detail: text.slice(0, 160), status: "done", source: "maria" },
    ]).catch((err) => log.warn("AI activity was not recorded:", err));
    return NextResponse.json({ spec }, { headers: NO_STORE });
  } catch (err) {
    log.error("Diagram failed", err);
    return NextResponse.json({ error: "Maria could not make a diagram right now." }, { status: 502, headers: NO_STORE });
  }
}
