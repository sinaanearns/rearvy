import { NextResponse, type NextRequest } from "next/server";

import { createAlertingSpendGuard } from "@/lib/business-accounts/spend-runtime";
import { businessStore } from "@/lib/business-accounts/runtime";
import { runAssistantInitiatives, settleAssistantReviews } from "@/lib/assistant-work/runtime";
import { runDailyDistillation } from "@/lib/capture/distill-runtime";
import { adminDb } from "@/lib/firebase/admin";
import { createFirestoreCallStore } from "@/lib/phone/call-firestore-store";
import { TRANSCRIPT_RETENTION_DAYS } from "@/lib/phone/call-flow";
import { createNumbers } from "@/lib/phone/numbers";
import { createFirestoreNumberStore } from "@/lib/phone/firestore-stores";
import { PhoneNotConfiguredError, phoneProviderFromEnv } from "@/lib/phone/runtime";
import { writeAuditEvent } from "@/lib/audit/writer";
import { createServerLogger } from "@/lib/server-logger";
import { getWorkSchedulerSecret, isScheduledJobAuthorized } from "@/lib/work/scheduler-auth";

export const runtime = "nodejs";
export const maxDuration = 300;

const log = createServerLogger("DailyJobApi");

/**
 * The once-a-day job (one cron entry, so it fits small plans): the distillation
 * pass, then the monthly phone-number rental renewals. Each step is independent:
 * one failing never stops the other, and the response says what each did.
 */
export async function GET(request: NextRequest) {
  if (!(await isScheduledJobAuthorized(request, getWorkSchedulerSecret(), "/api/internal/daily"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result: Record<string, unknown> = {};

  try {
    result.distillation = await runDailyDistillation();
  } catch (error) {
    log.error("Daily distillation failed:", error);
    result.distillation = { error: "failed" };
  }

  try {
    let provider;
    try {
      provider = phoneProviderFromEnv();
    } catch (error) {
      if (!(error instanceof PhoneNotConfiguredError)) throw error;
      provider = null;
    }
    if (provider) {
      const businesses = businessStore();
      const numbers = createNumbers({
        provider,
        store: createFirestoreNumberStore(adminDb),
        spend: createAlertingSpendGuard(),
        audit: async (event) => {
          await writeAuditEvent({
            userId: "daily-job",
            category: "phone",
            action: event.action,
            resourceId: event.resourceId,
            metadata: event.metadata,
            severity: "medium",
          });
        },
      });
      result.phoneRenewals = await numbers.renewMonthly({
        businessFor: async (businessId) => {
          const business = await businesses.getBusiness(businessId);
          if (!business || business.status !== "active") return null;
          return {
            id: business.id,
            platformCeilingUsdMonthly: business.platformCeilingUsdMonthly,
            caps: business.caps,
            phoneCountries: business.phoneCountries,
          };
        },
      });
    } else {
      result.phoneRenewals = { skipped: "phone calling is not set up" };
    }
  } catch (error) {
    log.error("Daily phone renewals failed:", error);
    result.phoneRenewals = { error: "failed" };
  }

  // Call transcripts are personal conversation: delete them after a week.
  try {
    const cutoff = new Date(Date.now() - TRANSCRIPT_RETENTION_DAYS * 86_400_000);
    result.transcriptsDeleted = await createFirestoreCallStore(adminDb).deleteStartedBefore(cutoff);
  } catch (error) {
    log.error("Pruning call transcripts failed:", error);
    result.transcriptsDeleted = { error: "failed" };
  }

  // Assistant work nobody flagged within its review window counts as fine, which builds trust.
  try {
    result.reviewsSettled = await settleAssistantReviews();
  } catch (error) {
    log.error("Settling assistant reviews failed:", error);
    result.reviewsSettled = { error: "failed" };
  }

  // Assistants start dated follow-ups from their own notes (people approve almost all of them).
  try {
    result.initiatives = await runAssistantInitiatives(request);
  } catch (error) {
    log.error("Assistant initiatives failed:", error);
    result.initiatives = { error: "failed" };
  }

  log.info("Daily job finished", result);
  return NextResponse.json({ ok: true, ...result });
}
