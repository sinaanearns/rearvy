import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { checkChatRateLimit, chatRateLimitHeaders } from "@/lib/chat/rate-limit";
import { createServerLogger } from "@/lib/server-logger";
import { performWebSearch } from "@/lib/ai/tools/web";
import { cleanTopic, pickYouTubeVideo } from "@/lib/voice/notch/tutorial-video";

export const runtime = "nodejs";

const log = createServerLogger("VoiceTutorialVideoApi");
const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Finds one tutorial video for what the user wants to learn. Nothing is stored.
 * No video found is a normal answer ({ video: null }); the notch then offers a
 * YouTube search instead.
 */
export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  let topic: string;
  try {
    const body = await readJsonRecord(request);
    topic = cleanTopic(body.topic);
  } catch (err) {
    const message = isRequestBodyError(err) || err instanceof Error ? err.message : "Invalid request.";
    return NextResponse.json({ error: message }, { status: 400, headers: NO_STORE });
  }
  if (topic.length < 2) {
    return NextResponse.json({ error: "A topic is required." }, { status: 400, headers: NO_STORE });
  }

  const rateLimit = await checkChatRateLimit(user.uid);
  if (!rateLimit.allowed) {
    return NextResponse.json({ video: null }, { headers: { ...chatRateLimitHeaders(rateLimit), ...NO_STORE } });
  }

  try {
    const search = await performWebSearch(`${topic} tutorial site:youtube.com`, 8);
    return NextResponse.json({ video: search.ok ? pickYouTubeVideo(search.results) : null }, { headers: NO_STORE });
  } catch (err) {
    log.warn("Tutorial video search failed; offering a plain search instead:", err);
    return NextResponse.json({ video: null }, { headers: NO_STORE });
  }
}
