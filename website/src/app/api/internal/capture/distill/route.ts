import { NextResponse, type NextRequest } from "next/server";

import { runDailyDistillation } from "@/lib/capture/distill-runtime";
import { createServerLogger } from "@/lib/server-logger";
import { getWorkSchedulerSecret, isWorkSchedulerRequestAuthorized } from "@/lib/work/scheduler-auth";

export const runtime = "nodejs";
export const maxDuration = 300;

const log = createServerLogger("CaptureDistillApi");

/**
 * Runs only the distillation pass (the daily job, `/api/internal/daily`, runs it
 * together with the phone-number renewals). Authorized with the scheduler secret.
 */
export async function GET(request: NextRequest) {
  if (!isWorkSchedulerRequestAuthorized(request, getWorkSchedulerSecret())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const report = await runDailyDistillation();
    log.info("Distillation pass finished", report);
    return NextResponse.json({ ok: true, ...report });
  } catch (error) {
    log.error("Distillation pass failed:", error);
    return NextResponse.json({ error: "Distillation failed." }, { status: 500 });
  }
}
