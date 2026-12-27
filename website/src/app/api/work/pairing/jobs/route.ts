import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { readJsonRecord } from "@/lib/api/request-body";
import {
  finishLocalWorkJob,
  pollLocalWorkJobs,
  queueLocalWorkJob,
} from "@/lib/work/pairing";
import { completeProcessSessionFromLocalJob } from "@/lib/work/processes";

export const runtime = "nodejs";
// A device poll is held open up to LOCAL_JOB_POLL_WAIT_MS while it waits for work.
export const maxDuration = 60;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const { searchParams } = new URL(request.url);
  const deviceId = searchParams.get("deviceId") || "";
  const parsedLimit = Number(searchParams.get("limit") || 5);
  const limit = Number.isFinite(parsedLimit) ? parsedLimit : 5;
  // Older desktop builds send no waitMs and get an immediate answer, as before.
  const waitMs = Number(searchParams.get("waitMs") || 0);

  if (!deviceId) {
    return NextResponse.json({ error: "deviceId is required." }, { status: 400 });
  }

  const jobs = await pollLocalWorkJobs(adminDb, auth.user.uid, deviceId, limit, Number.isFinite(waitMs) ? waitMs : 0);
  if (!jobs) {
    return NextResponse.json({ error: "Paired device not found." }, { status: 404 });
  }

  return NextResponse.json({ jobs });
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  let body: Record<string, unknown>;
  try {
    body = await readJsonRecord(request);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid request body.";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  const action = typeof body.action === "string" ? body.action : "queue";

  if (action === "queue") {
    const jobType =
      body.jobType === "browser_session" ||
      body.jobType === "terminal" ||
      body.jobType === "healthcheck"
        ? body.jobType
        : "desktop_workflow";
    const payload = isRecord(body.payload) ? body.payload : {};
    const job = await queueLocalWorkJob(adminDb, {
      userId: auth.user.uid,
      deviceId: typeof body.deviceId === "string" ? body.deviceId : null,
      runId: typeof body.runId === "string" ? body.runId : null,
      jobType,
      payload,
    });
    return NextResponse.json({ ok: true, job }, { status: 201 });
  }

  if (action === "finish") {
    const deviceId = typeof body.deviceId === "string" ? body.deviceId : "";
    const jobId = typeof body.jobId === "string" ? body.jobId : "";
    if (!deviceId || !jobId) {
      return NextResponse.json({ error: "deviceId and jobId are required." }, { status: 400 });
    }
    const job = await finishLocalWorkJob(adminDb, auth.user.uid, deviceId, jobId, {
      status: typeof body.status === "string" ? body.status : "completed",
      result: isRecord(body.result) ? body.result : null,
      error: typeof body.error === "string" ? body.error : null,
    });
    if (!job) {
      return NextResponse.json({ error: "Local job not found." }, { status: 404 });
    }
    const completedJob = job as typeof job & {
      job_type?: string;
      payload?: Record<string, unknown>;
      alreadyFinished?: boolean;
    };
    // Only the job that started a process ends it; its stdin and stop jobs finish while it may still run.
    const startedProcess =
      isRecord(completedJob.payload) &&
      (completedJob.payload.action === "start" || completedJob.payload.action === undefined);
    if (completedJob.job_type === "terminal" && startedProcess && !completedJob.alreadyFinished) {
      await completeProcessSessionFromLocalJob(adminDb, auth.user.uid, {
        id: completedJob.id,
        status: completedJob.status,
        result: completedJob.result,
        error: completedJob.error,
        payload: isRecord(completedJob.payload) ? completedJob.payload : {},
      });
    }
    return NextResponse.json({ ok: true, job });
  }

  return NextResponse.json({ error: "Unsupported local job action." }, { status: 400 });
}
