import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { checkChatRateLimit } from "@/lib/chat/rate-limit";
import { FreeAllowanceExhaustedError } from "@/lib/chat/free-cloud-gate";
import { AllowanceTimeout, designInput, direct } from "@/lib/motion/director";
import { narration } from "@/lib/motion/voice";
export const runtime = "nodejs";
export const maxDuration = 250;
export async function POST(req: NextRequest) {
  const { user, error } = await requireAuth(req);
  if (error) return error;
  const problem = (message: string, status: number) =>
    NextResponse.json({ error: message }, { status });
  if (!(await checkChatRateLimit(user.uid)).allowed)
    return problem("Please wait before generating again.", 429);
  if (Number(req.headers.get("content-length")) > 3500000)
    return problem("Reference too large.", 413);
  const body = await req.json().catch(() => null);
  const headers = { "Cache-Control": "private, no-store" };
  const voice = body?.action === "voice";
  try {
    if (voice) {
      if (
        typeof body.text !== "string" ||
        !body.text.trim() ||
        body.text.length > 1000
      )
        return problem("Enter up to 1000 characters.", 400);
      const audio = await narration(body.text);
      return new Response(new Uint8Array(Buffer.from(audio.data, "base64")), {
        headers: { ...headers, "Content-Type": audio.type },
      });
    }
    const b = designInput.safeParse(body);
    if (!b.success) return problem("Check the reference and duration.", 400);
    return NextResponse.json(await direct(b.data, user.uid, req.signal), {
      headers,
    });
  } catch (e) {
    if (e instanceof FreeAllowanceExhaustedError)
      return problem(e.message, 429);
    if (e instanceof AllowanceTimeout)
      return problem(
        "The planning service timed out checking AI usage. Retry, or specify a silent promo with numbered scenes, colors, visuals and quoted titles.",
        503,
      );
    if (e instanceof Error && e.message === "Unchanged storyboard")
      return problem(
        "The planner repeated the last storyboard. Try a more specific change. No replacement was generated.",
        422,
      );
    if (e instanceof Error && e.message.endsWith(" 429"))
      return problem(
        "Design service busy. Wait a minute before trying again.",
        429,
      );
    return problem(
      voice
        ? "Could not synthesize speech. Attach a recording or turn narration off."
        : "Could not create a valid design. Try a shorter brief or a different reference.",
      503,
    );
  }
}
