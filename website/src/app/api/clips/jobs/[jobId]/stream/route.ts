import { NextRequest, NextResponse } from "next/server";

import { requireAuth } from "@/lib/firebase/middleware";
import {
  getLiveClipJob,
  loadClipJob,
  subscribeToClipJob,
} from "@/lib/clips/job-store";
import { toClipJobSnapshot, type ClipJob } from "@/lib/clips/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ jobId: string }> };

const HEARTBEAT_MS = 15_000;

/**
 * Server-sent events for live pipeline progress.
 *
 * The client reads this with `fetch` rather than `EventSource` so the Firebase ID
 * token travels in the Authorization header instead of the URL.
 */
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

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let unsubscribe: (() => void) | null = null;
      let heartbeat: NodeJS.Timeout | null = null;

      const send = (event: string, payload: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`)
          );
        } catch {
          close();
        }
      };

      const close = () => {
        if (closed) return;
        closed = true;
        unsubscribe?.();
        if (heartbeat) clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          // Already closed by the client.
        }
      };

      const emit = (current: ClipJob) => {
        send("progress", toClipJobSnapshot(current));

        if (
          current.status === "completed" ||
          current.status === "failed" ||
          current.status === "cancelled"
        ) {
          send("done", toClipJobSnapshot(current));
          close();
        }
      };

      // Replay current state immediately so a late subscriber is never blank.
      emit(job);

      // A job restored from Firestore has no live process to listen to.
      if (getLiveClipJob(jobId)) {
        unsubscribe = subscribeToClipJob(jobId, emit);

        heartbeat = setInterval(() => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(": keep-alive\n\n"));
          } catch {
            close();
          }
        }, HEARTBEAT_MS);
        heartbeat.unref?.();
      } else {
        close();
      }

      request.signal.addEventListener("abort", close, { once: true });
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
