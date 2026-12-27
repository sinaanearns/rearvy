import { NextResponse, type NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { runMeetingReminders } from "@/lib/meetings/reminders";
import { getWorkSchedulerSecret, isScheduledJobAuthorized } from "@/lib/work/scheduler-auth";

export const runtime = "nodejs";
export const maxDuration = 60;

const path = "/api/internal/meetings/reminders";

export async function POST(request: NextRequest) {
  if (!(await isScheduledJobAuthorized(request, getWorkSchedulerSecret(), path))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json(await runMeetingReminders(adminDb));
}
