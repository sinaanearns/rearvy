import { after, NextResponse, type NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { runPendingAgentEvents } from "@/lib/agent-events/store";
import { scanDueWorkAutomations } from "@/lib/work/runtime";
import { scanDueWorkListeners } from "@/lib/work/listeners";
import {
  recoverExpiredMissionCycles,
  scanDueMissionCycles,
} from "@/lib/work/mission-scheduler";
import { sweepStaleAgentReservations } from "@/lib/work/agent/agent-usage-ledger";
import { runAgentReviewPass } from "@/lib/work/agent/agent-review-runtime";
import { runAutomationsTick } from "@/lib/flows/tick";
import {
  CHAIN_DEPTH_HEADER,
  chainDelayMs,
  earliestContinuousWake,
  fireSchedulerLink,
  isContinuousChainEnabled,
  nextIdleDepth,
  parseChainDepth,
  sleep,
} from "@/lib/work/continuous/continuous-chain";
import {
  getWorkSchedulerSecret,
  isScheduledJobAuthorized,
  normalizeSchedulerLimit,
} from "@/lib/work/scheduler-auth";

export const runtime = "nodejs";
// A link runs a worker's step and then waits to start the next one, so it needs
// the longest window the platform allows.
export const maxDuration = 300;

function getWorkerSecret() {
  return getWorkSchedulerSecret();
}

const IDLE_BROWSER_SWEEP_EVERY_MS = 60_000;
let lastIdleBrowserSweepAt = 0;
// Reviews of connected apps are slow-moving; each account is also held to a three-hour gap.
const AGENT_REVIEW_EVERY_MS = 10 * 60_000;
let lastAgentReviewAt = 0;

async function runWorkScheduler(limit: number) {
  after(async () => {
    try {
      const [{ pollStaffing }, { cleanup }] = await Promise.all([
        import("@/lib/manpower/sync"), import("@/lib/manpower/store")
      ]);
      const jobs = await Promise.allSettled([cleanup(), pollStaffing()]);
      if (jobs.some(job => job.status === "rejected")) console.warn("staffing.scheduler.retry");
    } catch { console.warn("staffing.scheduler.unavailable"); }
  });
  const missionRecovery = await recoverExpiredMissionCycles(adminDb, { limit });
  // Settle usage a crashed worker left reserved before deciding who is due, so
  // a refund lands before the next claim is judged against the allowance.
  const agentUsage = await sweepStaleAgentReservations(adminDb, { limit });
  const [scheduled, listeners, missions] = await Promise.all([
    scanDueWorkAutomations(adminDb, { limit }),
    scanDueWorkListeners(adminDb, { limit }),
    scanDueMissionCycles(adminDb, { limit }),
  ]);
  const events = await runPendingAgentEvents(adminDb, {
    limit: Math.min(limit, 25),
  });
  // Chat-built automations (schedules, waits, approvals). Never throws.
  const automations = await runAutomationsTick(adminDb, { limit });
  // Backstop for cloud browsers whose own idle check never ran. At most once a
  // minute per instance: continuous workers re-run this scheduler every few
  // seconds, and each sweep is a database query.
  let idleBrowsersClosed = 0;
  if (Date.now() - lastIdleBrowserSweepAt >= IDLE_BROWSER_SWEEP_EVERY_MS) {
    lastIdleBrowserSweepAt = Date.now();
    const { closeIdleCloudBrowsers } = await import("@/lib/cloud-computer/service");
    idleBrowsersClosed = await closeIdleCloudBrowsers().catch(() => 0);
  }

  // Opt-in suggestions from connected apps. Never throws, and never runs more than every ten minutes.
  let agentReviews: Awaited<ReturnType<typeof runAgentReviewPass>> | null = null;
  if (Date.now() - lastAgentReviewAt >= AGENT_REVIEW_EVERY_MS) {
    lastAgentReviewAt = Date.now();
    agentReviews = await runAgentReviewPass(adminDb).catch(() => null);
  }

  return {
    ok: true,
    agentReviews,
    scheduled,
    listeners,
    missions,
    missionRecovery,
    agentUsage,
    events,
    automations,
    idleBrowsersClosed,
  };
}

type SchedulerResult = Awaited<ReturnType<typeof runWorkScheduler>>;

/**
 * Keeps continuous missions going between cron ticks: if one is due again
 * within seconds, schedule one more scheduler run for that moment. See
 * `continuous-chain.ts` for why this is safe and how a gap is repaired.
 */
async function continueContinuousChain(
  request: NextRequest,
  secret: string,
  result: SchedulerResult
) {
  if (!isContinuousChainEnabled()) return { chained: false as const };
  const idleDepth = parseChainDepth(request.headers.get(CHAIN_DEPTH_HEADER));
  const now = new Date();
  try {
    const wake = await earliestContinuousWake(adminDb, { now });
    const didWork =
      result.missions.claimed > 0 || (result.events?.processed ?? 0) > 0;
    const nextDepth = nextIdleDepth(idleDepth, didWork);
    const delay = chainDelayMs(wake, now, nextDepth);
    if (delay === null) return { chained: false as const };
    const origin = request.nextUrl.origin;
    after(async () => {
      await sleep(delay);
      await fireSchedulerLink({ origin, secret, idleDepth: nextDepth });
    });
    return { chained: true as const, inMs: delay };
  } catch {
    return { chained: false as const };
  }
}

export async function GET(request: NextRequest) {
  const shouldRun =
    request.nextUrl.searchParams.get("run") === "1" ||
    request.nextUrl.searchParams.get("execute") === "1";

  if (!shouldRun) {
    return NextResponse.json({
      ok: true,
      runtime: "work-scheduler",
    });
  }

  const workerSecret = getWorkerSecret();
  if (!workerSecret) {
    return NextResponse.json(
      { error: "WORK_SCHEDULER_SECRET is not configured." },
      { status: 503 }
    );
  }

  if (!(await isScheduledJobAuthorized(request, workerSecret, "/api/internal/work/scheduler/run"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const limit = normalizeSchedulerLimit(request.nextUrl.searchParams.get("limit"));
  const result = await runWorkScheduler(limit);
  const continuous = await continueContinuousChain(request, workerSecret, result);
  return NextResponse.json({ ...result, continuous });
}

export async function POST(request: NextRequest) {
  const workerSecret = getWorkerSecret();
  if (!workerSecret) {
    return NextResponse.json(
      { error: "WORK_SCHEDULER_SECRET is not configured." },
      { status: 503 }
    );
  }

  if (!(await isScheduledJobAuthorized(request, workerSecret, "/api/internal/work/scheduler/run"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const limit = normalizeSchedulerLimit(searchParams.get("limit"));
  const result = await runWorkScheduler(limit);
  const continuous = await continueContinuousChain(request, workerSecret, result);
  return NextResponse.json({ ...result, continuous });
}
