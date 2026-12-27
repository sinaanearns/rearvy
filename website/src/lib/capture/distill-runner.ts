import type { AssistantRecord } from "../business-accounts/assistants";
import type { BusinessRecord, MemberRecord } from "../business-accounts/service";
import { consumedEventIds, distill, type Generate } from "./distill";
import type { StoredCaptureEvent } from "./ingest";
import { MAX_RAW_AGE_HOURS } from "./retention";
import type { SpendOutcome } from "../business-accounts/usage";
import type { CapSet, SpendRequest } from "../business-accounts/caps";

/** What one distillation costs, charged to the business before the model is called. */
export const DISTILL_ESTIMATED_USD = 0.02;

export interface DistillRunnerDeps {
  businesses: { listBusinesses(): Promise<BusinessRecord[]>; listMembers(businessId: string): Promise<MemberRecord[]> };
  events: {
    listEvents(memberId: string, limit?: number): Promise<StoredCaptureEvent[]>;
    deleteEvents(memberId: string, ids: string[]): Promise<void>;
  };
  assistants: {
    listAssistants(businessId: string): Promise<AssistantRecord[]>;
    saveAssistant(assistant: AssistantRecord): Promise<void>;
  };
  /** Charges the cost to the business and assistant caps first. Absent means unmetered (tests only). */
  spend?: {
    tryRecord(input: {
      businessId: string;
      assistantId: string | null;
      request: SpendRequest;
      ceilingUsd: number;
      businessCaps: CapSet | undefined;
      assistantCaps?: CapSet | null;
    }): Promise<SpendOutcome>;
  };
  generate: Generate;
  now: () => Date;
  newId: () => string;
}

export interface DistillRunReport {
  members: number;
  applied: number;
  discarded: number;
  skipped: number;
  /** People whose distillation was held back because a spending cap was reached. */
  capped: number;
  eventsDeleted: number;
}

/**
 * One pass over every business. For each person:
 *  - if capture is off for the business, or the person is disabled, all their
 *    stored events are deleted;
 *  - otherwise events older than the retention window are deleted, and the rest
 *    are distilled into the person's assistant, then deleted once applied.
 * A failure for one person never stops the others.
 */
export async function runDistillationPass(deps: DistillRunnerDeps): Promise<DistillRunReport> {
  const report: DistillRunReport = { members: 0, applied: 0, discarded: 0, skipped: 0, capped: 0, eventsDeleted: 0 };
  const now = deps.now();
  const cutoff = now.getTime() - MAX_RAW_AGE_HOURS * 3_600_000;

  for (const business of await deps.businesses.listBusinesses()) {
    const captureOn = business.status === "active" && business.capture?.enabled === true;
    const members = await deps.businesses.listMembers(business.id);
    const assistants = captureOn ? await deps.assistants.listAssistants(business.id) : [];

    for (const member of members) {
      report.members += 1;
      try {
        const stored = await deps.events.listEvents(member.id, 1_000);
        if (stored.length === 0) continue;

        if (!captureOn || member.status !== "active") {
          await deps.events.deleteEvents(member.id, stored.map((event) => event.id));
          report.eventsDeleted += stored.length;
          continue;
        }

        const expired = stored.filter((event) => Date.parse(event.capturedAt) < cutoff).map((event) => event.id);
        if (expired.length > 0) {
          await deps.events.deleteEvents(member.id, expired);
          report.eventsDeleted += expired.length;
        }
        const fresh = stored.filter((event) => !expired.includes(event.id));

        const assistant = assistants.find((candidate) => candidate.status === "active" && candidate.assigneeIds.includes(member.id));
        if (!assistant || fresh.length === 0) {
          report.skipped += 1;
          continue;
        }

        // Charge first: a person over their cap is not distilled, and their events wait.
        if (deps.spend) {
          const charge = await deps.spend.tryRecord({
            businessId: business.id,
            assistantId: assistant.id,
            request: { usd: DISTILL_ESTIMATED_USD },
            ceilingUsd: business.platformCeilingUsdMonthly,
            businessCaps: business.caps,
            assistantCaps: assistant.caps ?? null,
          });
          if (!charge.allowed) {
            report.capped += 1;
            continue;
          }
        }

        const outcome = await distill({ events: fresh, assistant, generate: deps.generate, now, newId: deps.newId });
        if (outcome.status === "applied") {
          await deps.assistants.saveAssistant(outcome.assistant);
          const ids = consumedEventIds(fresh, outcome.consumedThrough);
          await deps.events.deleteEvents(member.id, ids);
          report.applied += 1;
          report.eventsDeleted += ids.length;
        } else if (outcome.status === "discarded") {
          report.discarded += 1;
        } else {
          report.skipped += 1;
        }
      } catch {
        report.skipped += 1;
      }
    }
  }
  return report;
}
