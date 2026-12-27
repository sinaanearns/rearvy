import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { archiveAutomation, createAutomationContext, setActive } from "@/lib/flows/api";
import { automationDetail, updateFromEditor } from "@/lib/flows/editor";
import { automationErrorResponse } from "../respond";

export const runtime = "nodejs";

/** One automation with its editor fields and recent runs. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const { id } = await params;
  try {
    const ctx = createAutomationContext(adminDb, auth.user.uid);
    return NextResponse.json(await automationDetail(ctx, id));
  } catch (error) {
    return automationErrorResponse(error, "Failed to load the automation.");
  }
}

/** Saves the detail dialog: name, look, instructions, access, notify and schedule. */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const { id } = await params;
  try {
    const body = (await readJsonRecord(request)) ?? {};
    const ctx = createAutomationContext(adminDb, auth.user.uid);
    return NextResponse.json(await updateFromEditor(ctx, id, body));
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid request body." }, { status: 400 });
    }
    return automationErrorResponse(error, "Failed to save the automation.");
  }
}

/** Activate or pause one automation: `{ "active": boolean }`. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const { id } = await params;
  try {
    const body = await readJsonRecord(request);
    if (typeof body?.active !== "boolean") {
      return NextResponse.json({ error: "Send { \"active\": true } or { \"active\": false }." }, { status: 400 });
    }
    const ctx = createAutomationContext(adminDb, auth.user.uid);
    return NextResponse.json(await setActive(ctx, id, body.active));
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid request body." }, { status: 400 });
    }
    return automationErrorResponse(error, "Failed to update the automation.");
  }
}

/** Archives the automation. Its run history and data tables are kept. */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const { id } = await params;
  try {
    const ctx = createAutomationContext(adminDb, auth.user.uid);
    return NextResponse.json(await archiveAutomation(ctx, id));
  } catch (error) {
    return automationErrorResponse(error, "Failed to archive the automation.");
  }
}
