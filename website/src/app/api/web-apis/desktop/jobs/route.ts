import { NextRequest, NextResponse } from "next/server";

import { isRecord, readJsonRecord } from "@/lib/api/request-body";
import { claimNextWebApiJob, DESKTOP_POLL_WAIT_MS, finishWebApiJob, getRunningWebApiJob } from "@/lib/api-anything/jobs";
import { WebApiError } from "@/lib/api-anything/spec";
import { getWebApiSiteRecord, learnedSpecOf, sessionTextOf, syncWebApiSite } from "@/lib/api-anything/store";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";

/**
 * The owner's desktop app asks here for web API work (a long poll) and
 * reports each result. A claimed job carries the site's current learned spec
 * and session so the desktop runs with the same state the cloud has; a
 * finished job carries back what the desktop learned, saved before the job is
 * marked done so the waiting tool's next call already sees it.
 */

export const runtime = "nodejs";
export const maxDuration = 60;

const log = createServerLogger("WebApiDesktopJobs");

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  const userId = auth.user.uid;

  const { searchParams } = new URL(request.url);
  const waitMs = Math.min(Math.max(Number(searchParams.get("waitMs") ?? DESKTOP_POLL_WAIT_MS) || 0, 0), DESKTOP_POLL_WAIT_MS);
  const job = await claimNextWebApiJob(adminDb, userId, {
    waitMs,
    platform: searchParams.get("platform"),
    appVersion: searchParams.get("appVersion"),
  });
  if (!job) return NextResponse.json({ job: null });

  const site = typeof job.input.site === "string" ? job.input.site : null;
  let sync: { site: string; spec: unknown; sessionText: string | null; forget: boolean } | null = null;
  if (site) {
    const record = await getWebApiSiteRecord(adminDb, userId, site);
    sync = {
      site,
      spec: learnedSpecOf(record),
      sessionText: sessionTextOf(record),
      // The owner removed this site: the desktop signs out and deletes its copy first.
      forget: Boolean(record?.forgotten_at),
    };
  }
  return NextResponse.json(
    { job: { ...job, sync } },
    // The session is the owner's own cookie jar; never cache it.
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  const userId = auth.user.uid;

  let body: Record<string, unknown>;
  try {
    body = await readJsonRecord(request);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid request body." }, { status: 400 });
  }

  const jobId = typeof body.jobId === "string" ? body.jobId : "";
  let result = isRecord(body.result) ? body.result : null;
  const ok = body.ok === true && result !== null;
  const error = typeof body.error === "string" ? body.error : null;

  const running = await getRunningWebApiJob(adminDb, userId, jobId);
  if (!running) return NextResponse.json({ error: "That job is no longer waiting." }, { status: 404 });

  // Only the site the job was about, and only from a job this desktop claimed.
  if (ok && isRecord(body.sync) && typeof body.sync.site === "string" && body.sync.site === running.input.site) {
    try {
      await syncWebApiSite(adminDb, userId, {
        site: body.sync.site,
        spec: body.sync.spec ?? undefined,
        sessionText: typeof body.sync.sessionText === "string" ? body.sync.sessionText : null,
      });
    } catch (syncError) {
      const message = syncError instanceof WebApiError ? syncError.message : "The desktop's result could not be saved.";
      if (!(syncError instanceof WebApiError)) log.error("Web API sync failed", syncError);
      result = { ...result, syncError: message };
    }
  }

  const finished = await finishWebApiJob(adminDb, userId, jobId, { ok, result, error });
  if (!finished) return NextResponse.json({ error: "That job is no longer waiting." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
