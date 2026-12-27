import { NextRequest, NextResponse } from "next/server";

import { requireAuth } from "@/lib/firebase/middleware";
import {
  cancelClipJob,
  deleteClipJob,
  loadClipJob,
} from "@/lib/clips/job-store";
import { removeClipWorkspace } from "@/lib/clips/pipeline";
import { toClipJobSnapshot } from "@/lib/clips/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ jobId: string }> };

export async function GET(request: NextRequest, context: RouteContext) {
  const auth = await requireAuth(request);
  if (auth.error) {
    return auth.error;
  }

  const { jobId } = await context.params;
  const job = await loadClipJob(jobId, auth.user.uid);

  if (!job) {
    return NextResponse.json({ error: "Clip job not found" }, { status: 404 });
  }

  return NextResponse.json({ job: toClipJobSnapshot(job) });
}

/** Cancel a running job without deleting its record. */
export async function PATCH(request: NextRequest, context: RouteContext) {
  const auth = await requireAuth(request);
  if (auth.error) {
    return auth.error;
  }

  const { jobId } = await context.params;
  const job = await loadClipJob(jobId, auth.user.uid);

  if (!job) {
    return NextResponse.json({ error: "Clip job not found" }, { status: 404 });
  }

  const cancelled = cancelClipJob(jobId);

  return NextResponse.json({
    cancelled,
    job: toClipJobSnapshot(job),
  });
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  const auth = await requireAuth(request);
  if (auth.error) {
    return auth.error;
  }

  const { jobId } = await context.params;
  const deleted = await deleteClipJob(jobId, auth.user.uid);

  if (!deleted) {
    return NextResponse.json({ error: "Clip job not found" }, { status: 404 });
  }

  await removeClipWorkspace(jobId);

  return NextResponse.json({ deleted: true });
}
