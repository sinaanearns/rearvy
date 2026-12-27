import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createAutomationContext, runAutomation } from "@/lib/flows/api";
import { automationErrorResponse } from "../../respond";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Runs the automation for real, once, on the owner's click. Approval steps
 * inside the automation still pause the run for the owner's decision.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const { id } = await params;
  try {
    const ctx = createAutomationContext(adminDb, auth.user.uid);
    const result = await runAutomation(ctx, id);
    return NextResponse.json({
      runId: result.runId,
      status: result.status,
      error: result.error,
      waitingForApproval: result.waiting.some((w) => w.kind === "approval"),
    });
  } catch (error) {
    return automationErrorResponse(error, "Failed to run the automation.");
  }
}
