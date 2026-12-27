import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createAutomationContext, useTemplate as saveFromTemplate } from "@/lib/flows/api";
import { cleanAppearance } from "@/lib/flows/editor";
import { automationErrorResponse } from "../respond";

export const runtime = "nodejs";

/** Saves a template as a paused draft with its default inputs: `{ "templateId": string }`. */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const body = await readJsonRecord(request);
    const templateId = typeof body?.templateId === "string" ? body.templateId.trim() : "";
    if (!templateId) {
      return NextResponse.json({ error: "Choose a template." }, { status: 400 });
    }
    const ctx = createAutomationContext(adminDb, auth.user.uid);
    const result = await saveFromTemplate(ctx, { templateId, appearance: cleanAppearance(body?.appearance) });
    if (!result.saved) {
      return NextResponse.json({ error: result.errors[0] ?? "That template could not be saved.", issues: result.errors }, { status: 400 });
    }
    return NextResponse.json({ id: result.id, status: result.status, summary: result.summary }, { status: 201 });
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid request body." }, { status: 400 });
    }
    return automationErrorResponse(error, "Failed to add the template.");
  }
}
