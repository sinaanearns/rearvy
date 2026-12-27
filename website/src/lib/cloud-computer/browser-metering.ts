import type { Firestore } from "firebase-admin/firestore";

import { settleAgentUsage } from "@/lib/work/agent/agent-usage-ledger";
import {
  aiAllowanceExhaustedMessage,
  checkChatAiAllowance,
  type AiAllowanceCheck,
} from "@/lib/work/agent/computer/ai-allowance-gate";
import {
  reserveProviderSeconds,
  settleProviderSeconds,
  type ProviderBudgetReservation,
} from "@/lib/work/agent/computer/providers/provider-budget";
import { getComputerProvider } from "@/lib/work/agent/computer/providers/provider-registry";

/**
 * Guards for a cloud browser (Browserbase) session: open to every signed-in
 * user, limited in how many run at once, paid from free seconds only, and
 * paused with the user's AI allowance. The session reserves its full
 * timeout up front and settles to the real duration when it stops; a session
 * that ends on the provider's own timeout keeps the full reservation, which
 * over-counts but never under-counts free time.
 */
type Env = Record<string, string | undefined>;

export type BrowserSessionMeter = {
  provider_budget: ProviderBudgetReservation | null;
  /** Legacy: sessions started before browser minutes followed the AI allowance. */
  usage_key: string | null;
  user_id: string;
  reserved_seconds: number;
  started_at: string;
};

export type BrowserMeteringOutcome =
  | { ok: true; meter: BrowserSessionMeter; maxActiveSessions: number }
  | { ok: false; error: string; code: number; aiAllowanceSpent?: boolean };

export async function beginBrowserMetering(
  db: Firestore,
  input: {
    userId: string;
    sessionKey: string;
    seconds: number;
    /** The deployment-wide default, used for accounts without a per-agent plan. */
    defaultMaxActiveSessions: number;
    env?: Env;
    now?: number;
    aiAllowance?: AiAllowanceCheck;
  }
): Promise<BrowserMeteringOutcome> {
  const env = input.env ?? process.env;
  const nowMs = input.now ?? Date.now();
  const seconds = Math.max(1, Math.ceil(input.seconds));

  const ai = await (input.aiAllowance ?? checkChatAiAllowance)(input.userId, db);
  if (!ai.allowed) {
    return { ok: false, code: 429, error: aiAllowanceExhaustedMessage(ai), aiAllowanceSpent: true };
  }

  // Every signed-in Rearvy user (website or desktop app) gets the cloud
  // browser, with the same limit whatever the plan; the free-time budget below
  // is what keeps it from ever becoming a bill.
  const maxActiveSessions = input.defaultMaxActiveSessions;

  const provider = getComputerProvider("browserbase");
  const providerBudget = provider
    ? await reserveProviderSeconds(db, provider, seconds, { env, now: new Date(nowMs) })
    : null;
  if (provider && !providerBudget) {
    return {
      ok: false,
      code: 429,
      error:
        "Rearvy's free cloud browser time is used up for this month. Your own browser in Rearvy Desktop still works.",
    };
  }

  // No per-user browser minutes: the browser follows the AI allowance instead
  // (checked before every start and command), so there is no ledger entry.
  const usageKey: string | null = null;

  return {
    ok: true,
    maxActiveSessions,
    meter: {
      provider_budget: providerBudget,
      usage_key: usageKey,
      user_id: input.userId,
      reserved_seconds: seconds,
      started_at: new Date(nowMs).toISOString(),
    },
  };
}

/** Settles a session's reservations to its real duration. Safe to call twice. */
export async function finishBrowserMetering(
  db: Firestore,
  meter: BrowserSessionMeter,
  options: { now?: number; failed?: boolean } = {}
) {
  const nowMs = options.now ?? Date.now();
  const elapsed = options.failed
    ? 0
    : Math.max(1, Math.ceil((nowMs - Date.parse(meter.started_at)) / 1000));
  const actual = Math.min(elapsed, meter.reserved_seconds);
  if (meter.provider_budget) {
    await settleProviderSeconds(db, meter.provider_budget, actual);
  }
  if (meter.usage_key) {
    await settleAgentUsage(db, {
      userId: meter.user_id,
      key: meter.usage_key,
      outcome: options.failed ? "release" : "commit",
      actualUnits: options.failed ? undefined : actual,
      now: new Date(nowMs).toISOString(),
    });
  }
}

export function parseBrowserSessionMeter(value: unknown): BrowserSessionMeter | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  if (typeof data.user_id !== "string" || typeof data.started_at !== "string") return null;
  const budget = data.provider_budget as Record<string, unknown> | null | undefined;
  return {
    user_id: data.user_id,
    started_at: data.started_at,
    reserved_seconds: typeof data.reserved_seconds === "number" ? data.reserved_seconds : 0,
    usage_key: typeof data.usage_key === "string" ? data.usage_key : null,
    provider_budget:
      budget &&
      typeof budget.provider === "string" &&
      typeof budget.month === "string" &&
      typeof budget.seconds === "number"
        ? {
            provider: budget.provider as ProviderBudgetReservation["provider"],
            month: budget.month,
            seconds: budget.seconds,
          }
        : null,
  };
}
