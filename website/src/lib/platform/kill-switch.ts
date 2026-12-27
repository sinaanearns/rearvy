import type { SpendRequest } from "../business-accounts/caps";
import type { SpendOutcome } from "../business-accounts/usage";

/**
 * Platform kill switch. One flag, controlled only by the platform admin, that
 * stops every paid action across all businesses at once: a protection against a
 * bug, abuse or a runaway bill, independent of any owner's caps. Refunds still
 * go through, so pausing never leaves a charge stuck.
 */

export interface KillSwitchState {
  paused: boolean;
  reason: string;
  changedAt: string | null;
}

export const KILL_SWITCH_OFF: KillSwitchState = { paused: false, reason: "", changedAt: null };

export interface KillSwitchStore {
  read(): Promise<KillSwitchState>;
  write(state: KillSwitchState): Promise<void>;
}

export const PAUSED_MESSAGE = "Paid actions are paused by Rearvy right now. Please try again later.";

export function createKillSwitch(deps: { store: KillSwitchStore; now?: () => Date; cacheMs?: number }) {
  const clock = () => (deps.now ? deps.now() : new Date());
  const cacheMs = deps.cacheMs ?? 5_000;
  let cached: { at: number; state: KillSwitchState } | null = null;

  return {
    /**
     * The current state, cached for a few seconds so every paid action does not
     * read the database. If it cannot be read, spending is treated as paused:
     * when the protection cannot be checked, the safe answer is to stop.
     */
    async status(): Promise<KillSwitchState> {
      const nowMs = clock().getTime();
      if (cached && nowMs - cached.at < cacheMs) return cached.state;
      try {
        const state = await deps.store.read();
        cached = { at: nowMs, state };
        return state;
      } catch {
        return { paused: true, reason: "The platform safety check is unavailable.", changedAt: null };
      }
    },

    async set(input: { paused: boolean; reason?: string }): Promise<KillSwitchState> {
      const state: KillSwitchState = {
        paused: input.paused,
        reason: input.paused ? (input.reason ?? "").trim().slice(0, 200) : "",
        changedAt: clock().toISOString(),
      };
      await deps.store.write(state);
      cached = { at: clock().getTime(), state };
      return state;
    },
  };
}

export type KillSwitch = ReturnType<typeof createKillSwitch>;

type Guard<Input extends { request: SpendRequest }> = { tryRecord(input: Input): Promise<SpendOutcome> };

/** Wraps a spend guard so a paused platform refuses every charge. Refunds (non-positive amounts) still pass. */
export function withKillSwitch<Input extends { request: SpendRequest }>(guard: Guard<Input>, killSwitch: Pick<KillSwitch, "status">): Guard<Input> {
  return {
    async tryRecord(input) {
      const isRefund = input.request.usd <= 0 && Object.values(input.request.resources ?? {}).every((amount) => (amount ?? 0) <= 0);
      if (!isRefund && (await killSwitch.status()).paused) {
        return { allowed: false, level: "blocked", blockedBy: PAUSED_MESSAGE };
      }
      return guard.tryRecord(input);
    },
  };
}
