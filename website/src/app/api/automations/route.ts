import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createAutomationContext } from "@/lib/flows/api";
import { automationsDashboard } from "@/lib/flows/dashboard";
import { createInstructionAutomation } from "@/lib/flows/editor";
import { automationErrorResponse } from "./respond";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const ctx = createAutomationContext(adminDb, auth.user.uid);
    return NextResponse.json(await automationsDashboard(ctx));
  } catch (error) {
    return automationErrorResponse(error, "Failed to load your automations.");
  }
}

/** Creates an instruction automation (schedule + AI worker) and turns it on unless `activate` is false. */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const body = (await readJsonRecord(request)) ?? {};
    const ctx = createAutomationContext(adminDb, auth.user.uid);
    return NextResponse.json(await createInstructionAutomation(ctx, body), { status: 201 });
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid request body." }, { status: 400 });
    }
    return automationErrorResponse(error, "Failed to create the automation.");
  }
}
