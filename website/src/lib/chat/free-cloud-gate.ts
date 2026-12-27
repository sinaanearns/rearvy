/**
 * One daily token budget for everything that spends free AI: chat, Maria and
 * the workers. Callers that are not chat gate here before a model call and add
 * the real usage afterwards. Metered public-API calls pay with API credit
 * instead, so they never touch this budget.
 */
import { buildChatTokenUsageMetadata } from "@/lib/ai/token-usage";
import { isFreeCloudAIEnabled } from "@/lib/ai/free-cloud";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("FreeCloudGate");
const RECHECK_MS = 10_000;

export class FreeAllowanceExhaustedError extends Error {
  readonly code = "free_allowance_exhausted";
  constructor(
    readonly scope: "user" | "shared" | null,
    readonly resetAt: number
  ) {
    super(
      scope === "shared"
        ? "Rearvy's shared free AI allowance is used up for today. Please try again after the daily reset."
        : "You've reached today's free AI allowance. Please try again after the daily reset."
    );
    this.name = "FreeAllowanceExhaustedError";
  }
}

// A short memory keeps a burst of background calls from reading the counters each time.
const recent = new Map<string, { until: number; error: FreeAllowanceExhaustedError | null }>();

export function resetFreeCloudGateCache() {
  recent.clear();
}

/** Throws FreeAllowanceExhaustedError when the user or the shared pool is out of tokens today. */
export async function assertFreeCloudAllowance(
  userId: string | null | undefined,
  usageContext?: unknown
) {
  if (!userId || usageContext || !isFreeCloudAIEnabled()) return;
  const now = Date.now();
  const cached = recent.get(userId);
  if (cached && cached.until > now) {
    if (cached.error) throw cached.error;
    return;
  }

  let verdict: Awaited<ReturnType<typeof import("./free-cloud-allowance").checkFreeCloudAllowance>>;
  try {
    const [{ adminDb }, { checkFreeCloudAllowance }] = await Promise.all([
      import("@/lib/firebase/admin"),
      import("./free-cloud-allowance"),
    ]);
    verdict = await checkFreeCloudAllowance(userId, adminDb, now);
  } catch (error) {
    // A broken counter must not stop background work; chat itself still fails closed.
    log.warn("Free AI allowance could not be read", { error: error instanceof Error ? error.message : "unknown" });
    return;
  }
  if (!verdict) return;
  if (!verdict.allowed) {
    const error = new FreeAllowanceExhaustedError(verdict.scope === "shared" ? "shared" : "user", verdict.resetAt);
    recent.set(userId, { until: Math.min(verdict.resetAt, now + 60_000), error });
    throw error;
  }
  recent.set(userId, { until: now + RECHECK_MS, error: null });
}

/** Adds what a finished call really used to the daily budget. Never throws. */
export function recordFreeCloudUsage(
  userId: string | null | undefined,
  usage: unknown,
  usageContext?: unknown
) {
  if (!userId || usageContext || !isFreeCloudAIEnabled()) return;
  const tokens = buildChatTokenUsageMetadata({ usage }).totalTokens;
  if (!tokens) return;
  void (async () => {
    try {
      const [{ adminDb }, { recordFreeCloudTokens }] = await Promise.all([
        import("@/lib/firebase/admin"),
        import("./free-cloud-allowance"),
      ]);
      await recordFreeCloudTokens(userId, adminDb, tokens);
      // The counters moved, so the next gate check must read them again.
      recent.delete(userId);
    } catch (error) {
      log.warn("Could not record free AI token usage", { error: error instanceof Error ? error.message : "unknown" });
    }
  })();
}
