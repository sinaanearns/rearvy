import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { requireAuth } from "@/lib/firebase/middleware";
import { createPresentationFiles } from "@/lib/presentations/export";
import { isTemplateId, TEMPLATES } from "@/lib/presentations/templates";
import { deckSchema, PRESENTATION_DIRECTIONS, PRESENTATION_FORMATS } from "@/lib/presentations/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 400 * 1024;

const bodySchema = z.object({
  deck: deckSchema,
  direction: z.enum(PRESENTATION_DIRECTIONS).optional(),
  template: z.string().max(20).optional(),
  formats: z.array(z.enum(PRESENTATION_FORMATS as unknown as [string, ...string[]])).min(1).max(3),
  citations: z.record(z.string().max(40), z.object({ name: z.string().max(120), excerpt: z.string().max(300) })).optional(),
});

/**
 * Re-renders a deck the owner edited in the chat card into downloadable files.
 * Nothing is stored: the deck arrives in the request and the files go straight back.
 */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "That presentation is too large to export." }, { status: 413 });
  }
  let raw: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) {
      return NextResponse.json({ error: "That presentation is too large to export." }, { status: 413 });
    }
    raw = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "That presentation has an invalid shape." }, { status: 400 });
  }

  const files = await createPresentationFiles(parsed.data.deck, {
    formats: parsed.data.formats,
    direction: parsed.data.direction,
    citations: parsed.data.citations,
    motion: isTemplateId(parsed.data.template) ? TEMPLATES[parsed.data.template].motion : null,
  });
  return NextResponse.json({ files });
}
