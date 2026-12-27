import { monthKey, type CapSet, type SpendRequest } from "./caps";
import type { BusinessRecord } from "./service";
import type { SpendOutcome } from "./usage";

/**
 * Tells the business owner when spending nears or hits a cap. Each level is
 * sent once per business per month: the alert has a durable key, so a busy day
 * of actions at 85% does not produce a flood of alerts.
 */

export interface OwnerAlertDeps {
  /** The Firebase uid of the business's owner, or null if there is none yet. */
  findOwnerUid(businessId: string): Promise<string | null>;
  /** Creates an alert (and push) once per idempotency key. Returns null if it already existed. */
  createAlert(input: {
    userId: string;
    title: string;
    summary: string;
    messageText: string;
    severity: "info" | "warning" | "success";
    source: string;
    idempotencyKey: string;
  }): Promise<unknown>;
  now?: () => Date;
}

export type SpendLevel = "warn" | "blocked";

export function spendAlertContent(level: SpendLevel, businessName: string, detail: string) {
  if (level === "blocked") {
    return {
      title: "Spending limit reached",
      summary: `${businessName}: paid actions have stopped.`,
      messageText: `${detail} Paid actions have stopped. Raise the limit on the Team page to continue.`,
      severity: "warning" as const,
    };
  }
  return {
    title: "Spending is nearing the limit",
    summary: `${businessName} has used most of this month's limit.`,
    messageText: `${detail} Paid actions will stop when the limit is reached.`,
    severity: "info" as const,
  };
}

export async function notifyOwnerOfSpend(
  deps: OwnerAlertDeps,
  input: { business: Pick<BusinessRecord, "id" | "name">; level: SpendLevel; detail: string }
): Promise<boolean> {
  const ownerUid = await deps.findOwnerUid(input.business.id);
  if (!ownerUid) return false;
  const month = monthKey(deps.now ? deps.now() : new Date());
  const content = spendAlertContent(input.level, input.business.name, input.detail);
  const created = await deps.createAlert({
    userId: ownerUid,
    ...content,
    source: "spend-cap",
    idempotencyKey: `${input.business.id}:${month}:${input.level}`,
  });
  return created !== null;
}

type Guard = {
  tryRecord(input: {
    businessId: string;
    assistantId: string | null;
    request: SpendRequest;
    ceilingUsd: number;
    businessCaps: CapSet | undefined;
    assistantCaps?: CapSet | null;
  }): Promise<SpendOutcome>;
};

/**
 * Wraps a spend guard so a warning or a refusal also alerts the owner. A
 * failure to alert never changes the spending decision.
 */
export function withOwnerAlerts(
  guard: Guard,
  deps: OwnerAlertDeps,
  business: (businessId: string) => Promise<Pick<BusinessRecord, "id" | "name"> | null>
): Guard {
  return {
    async tryRecord(input) {
      const outcome = await guard.tryRecord(input);
      const level: SpendLevel | null = !outcome.allowed ? "blocked" : outcome.level === "warn" ? "warn" : null;
      if (level) {
        try {
          const record = await business(input.businessId);
          const detail = !outcome.allowed ? outcome.blockedBy : outcome.warnings[0] ?? "Spending is nearing the limit.";
          if (record) await notifyOwnerOfSpend(deps, { business: record, level, detail });
        } catch {
          // The decision stands even if the alert could not be sent.
        }
      }
      return outcome;
    },
  };
}
