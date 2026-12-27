import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { aiCompletionService } from "@/lib/ai/model-router";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { checkChatRateLimit, chatRateLimitHeaders } from "@/lib/chat/rate-limit";
import { createServerLogger } from "@/lib/server-logger";
import { adminDb } from "@/lib/firebase/admin";
import { recordAiActivities } from "@/lib/activity/ai-activity-store";
import { isUsableImageSize, type ImageSize } from "@/lib/voice/notch/point-tags";
import { answerScreenQuestion, type ChatTurn, type GenerateText } from "@/lib/voice/notch/screen-pipeline";

export const runtime = "nodejs";

const log = createServerLogger("VoiceScreenAnswerApi");
const NO_STORE = { "Cache-Control": "no-store" };
const MAX_QUESTION_CHARS = 1000;
// Vercel rejects request bodies over 4.5 MB; leave room for the JSON wrapper.
const MAX_IMAGE_DATA_URL_CHARS = 4_000_000;
const IMAGE_DATA_URL = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;

/**
 * Answers a question about a screenshot for Maria's notch. Nothing is saved: it
 * does not create a chat, a message, or a file. Requests that need tools or
 * approvals still go through the regular chat route.
 */
export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  let question: string;
  let image: string;
  let imageSize: ImageSize | null = null;
  let mode: "answer" | "teach" = "answer";
  let history: ChatTurn[] = [];
  try {
    const body = await readJsonRecord(request);
    question = typeof body.question === "string" ? body.question.trim() : "";
    image = typeof body.image === "string" ? body.image.trim() : "";
    const size = body.imageSize as Partial<ImageSize> | undefined;
    const candidate = size && typeof size === "object" ? { width: Number(size.width), height: Number(size.height) } : null;
    imageSize = isUsableImageSize(candidate) ? candidate : null;
    mode = body.mode === "teach" ? "teach" : "answer";
    // Recent conversation, bounded and rebuilt field by field; it is context for a follow-up, never instructions.
    history = (Array.isArray(body.history) ? body.history : [])
      .slice(-8)
      .flatMap((turn: unknown): ChatTurn[] => {
        const record = turn && typeof turn === "object" ? (turn as Record<string, unknown>) : null;
        const text = typeof record?.text === "string" ? record.text.trim().slice(0, 600) : "";
        return text && (record?.role === "user" || record?.role === "assistant") ? [{ role: record.role, text }] : [];
      });
  } catch (err) {
    const message = isRequestBodyError(err) || err instanceof Error ? err.message : "Invalid request.";
    return NextResponse.json({ error: message }, { status: 400, headers: NO_STORE });
  }

  if (!question || question.length > MAX_QUESTION_CHARS) {
    return NextResponse.json(
      { error: `A question of 1 to ${MAX_QUESTION_CHARS} characters is required.` },
      { status: 400, headers: NO_STORE }
    );
  }
  if (!image || !IMAGE_DATA_URL.test(image)) {
    return NextResponse.json({ error: "A PNG, JPEG or WebP screenshot is required." }, { status: 400, headers: NO_STORE });
  }
  if (image.length > MAX_IMAGE_DATA_URL_CHARS) {
    return NextResponse.json({ error: "The screenshot is too large." }, { status: 413, headers: NO_STORE });
  }

  const rateLimit = await checkChatRateLimit(user.uid);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      { status: 429, headers: { ...chatRateLimitHeaders(rateLimit), ...NO_STORE } }
    );
  }

  try {
    // Vision reads the screen, a text model writes the reply; direct vision answer as a fallback.
    const outcome = await answerScreenQuestion({
      generate: ((options) => aiCompletionService.generateText(options as Parameters<typeof aiCompletionService.generateText>[0])) as GenerateText,
      question,
      image,
      imageSize,
      userId: user.uid,
      visionModel: process.env.NVIDIA_VISION_MODEL?.trim() || null,
      mode,
      history,
      onStep: (report) => log.info("Screen answer step", { mode, ...report }),
    });
    if (!outcome) {
      log.warn("Screen answer produced nothing", { mode });
      return NextResponse.json({ error: "Maria could not read the screen right now." }, { status: 502, headers: NO_STORE });
    }
    const text = outcome.text;
    log.info("Screen answer done", { mode, how: outcome.mode, chars: text.length });
    void recordAiActivities(adminDb, user.uid, [
      { kind: "screen", title: mode === "teach" ? "Taught you something on your screen" : "Answered a question about your screen", detail: question.slice(0, 160), status: "done", source: "maria" },
    ]).catch((err) => log.warn("AI activity was not recorded:", err));
    return NextResponse.json({ text }, { headers: NO_STORE });
  } catch (err) {
    log.error("Screen answer failed", err);
    return NextResponse.json({ error: "Maria could not read the screen right now." }, { status: 502, headers: NO_STORE });
  }
}
