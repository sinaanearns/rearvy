import { NextRequest, NextResponse } from "next/server";

import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { listClipJobs } from "@/lib/clips/job-store";
import {
  ClipRuntimeUnavailableError,
  startClipJob,
} from "@/lib/clips/pipeline";
import { getClipRuntimeCapability } from "@/lib/clips/runtime";
import {
  CLIP_CAPTION_STYLES,
  toClipJobSnapshot,
  type ClipAspectRatio,
  type ClipCaptionStyle,
  type ClipJobOptions,
} from "@/lib/clips/types";

// The pipeline shells out to ffmpeg and yt-dlp, so this route needs the Node runtime.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const log = createServerLogger("ClipJobsApi");

const ASPECT_RATIOS: ClipAspectRatio[] = ["9:16", "1:1", "16:9"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseOptions(raw: unknown): Partial<ClipJobOptions> {
  if (!isRecord(raw)) {
    return {};
  }

  const options: Partial<ClipJobOptions> = {};

  if (typeof raw.clipCount === "number") options.clipCount = raw.clipCount;
  if (typeof raw.minDurationSeconds === "number") {
    options.minDurationSeconds = raw.minDurationSeconds;
  }
  if (typeof raw.maxDurationSeconds === "number") {
    options.maxDurationSeconds = raw.maxDurationSeconds;
  }
  if (typeof raw.aspectRatio === "string" && ASPECT_RATIOS.includes(raw.aspectRatio as ClipAspectRatio)) {
    options.aspectRatio = raw.aspectRatio as ClipAspectRatio;
  }
  if (
    typeof raw.captionStyle === "string" &&
    (CLIP_CAPTION_STYLES as readonly string[]).includes(raw.captionStyle)
  ) {
    options.captionStyle = raw.captionStyle as ClipCaptionStyle;
  }
  if (typeof raw.language === "string") options.language = raw.language;
  if (typeof raw.focus === "string") options.focus = raw.focus;

  return options;
}

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) {
    return auth.error;
  }

  const params = request.nextUrl.searchParams;
  const limit = Number(params.get("limit") || "50");
  const chatId = params.get("chatId");

  const [jobs, capability] = await Promise.all([
    listClipJobs({
      userId: auth.user.uid,
      limit: Number.isFinite(limit) ? Math.max(1, Math.min(100, limit)) : 50,
      chatId,
    }),
    getClipRuntimeCapability(),
  ]);

  return NextResponse.json({
    jobs: jobs.map((job) => toClipJobSnapshot(job)),
    capability: {
      available: capability.available,
      reason: capability.reason ?? null,
      hint: capability.hint ?? null,
      missing: capability.missing,
    },
  });
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) {
    return auth.error;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!isRecord(body) || typeof body.sourceUrl !== "string") {
    return NextResponse.json(
      { error: "sourceUrl is required" },
      { status: 400 }
    );
  }

  try {
    const job = await startClipJob({
      userId: auth.user.uid,
      sourceUrl: body.sourceUrl,
      options: parseOptions(body.options),
      layout: body.layout === "fit_blur" ? "fit_blur" : "crop",
      chatId: typeof body.chatId === "string" ? body.chatId : null,
      projectId: typeof body.projectId === "string" ? body.projectId : null,
      toolCallId: typeof body.toolCallId === "string" ? body.toolCallId : null,
    });

    log.info("Started clip job", { jobId: job.id, userId: auth.user.uid });

    return NextResponse.json({ job: toClipJobSnapshot(job) }, { status: 202 });
  } catch (error) {
    if (error instanceof ClipRuntimeUnavailableError) {
      return NextResponse.json(
        { error: error.message, hint: error.hint, code: "runtime_unavailable" },
        { status: 503 }
      );
    }

    const message = error instanceof Error ? error.message : "Failed to start clipping.";
    log.error("Failed to start clip job", error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
