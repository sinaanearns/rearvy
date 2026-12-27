import { timingSafeEqual } from "crypto";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

type SchedulerRequestLike = {
  headers: Pick<Headers, "get">;
  nextUrl: Pick<URL, "searchParams">;
};

function secretsMatch(provided: string | null, expected: string): boolean {
  if (!provided) return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function isWorkSchedulerRequestAuthorized(
  request: SchedulerRequestLike,
  workerSecret: string
) {
  if (!workerSecret) {
    return false;
  }

  const providedSecret =
    request.headers.get("x-work-scheduler-secret") ||
    request.headers.get("x-agent-events-worker-secret") ||
    request.headers.get("x-sync-worker-secret") ||
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
    request.nextUrl.searchParams.get("secret");

  return secretsMatch(providedSecret, workerSecret);
}

const googleKeys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

export async function isScheduledJobAuthorized(
  request: SchedulerRequestLike,
  workerSecret: string,
  jobPath: "/api/internal/work/scheduler/run" | "/api/internal/daily" | "/api/internal/meetings/reminders",
  env: Record<string, string | undefined> = process.env,
  keys: JWTVerifyGetKey = googleKeys,
) {
  if (isWorkSchedulerRequestAuthorized(request, workerSecret)) return true;

  const origin = env.GOOGLE_CLOUD_SCHEDULER_ORIGIN?.trim();
  const serviceAccount = env.GOOGLE_CLOUD_SCHEDULER_SERVICE_ACCOUNT?.trim();
  const authorization = request.headers.get("authorization");
  const token = authorization?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!origin || !serviceAccount || !token) return false;

  try {
    const { payload } = await jwtVerify(token, keys, {
      algorithms: ["RS256"],
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience: new URL(jobPath, origin).href,
      requiredClaims: ["exp", "sub"],
    });
    return payload.email_verified === true && payload.email === serviceAccount;
  } catch {
    return false;
  }
}

export function normalizeSchedulerLimit(value: string | null) {
  const parsedLimit = Number(value || 25);
  return Number.isFinite(parsedLimit)
    ? Math.min(Math.max(Math.floor(parsedLimit), 1), 100)
    : 25;
}

/**
 * The shared secret the scheduler accepts, from whichever of the deployment's
 * worker-secret variables is set. Empty means the scheduler is not configured.
 */
export function getWorkSchedulerSecret(env: Record<string, string | undefined> = process.env) {
  return (
    env.WORK_SCHEDULER_SECRET ||
    env.CRON_SECRET ||
    env.AGENT_EVENTS_WORKER_SECRET ||
    env.SYNC_WORKER_SECRET ||
    ""
  );
}
