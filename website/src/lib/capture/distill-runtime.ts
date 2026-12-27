import { randomUUID } from "node:crypto";

import { aiCompletionService } from "@/lib/ai/model-router";
import { createFirestoreAssistantStore } from "@/lib/business-accounts/assistant-firestore-store";
import { businessStore } from "@/lib/business-accounts/runtime";
import { createAlertingSpendGuard } from "@/lib/business-accounts/spend-runtime";
import { adminDb } from "@/lib/firebase/admin";
import { DistillationSchema } from "./distill";
import { runDistillationPass } from "./distill-runner";
import { createFirestoreCaptureStore } from "./events-store";

/**
 * The daily distillation pass wired to Firestore, the low-cost model router and
 * the alerting spend guard. Shared by the dedicated route and the daily job.
 */
export function runDailyDistillation() {
  return runDistillationPass({
    businesses: businessStore(),
    events: createFirestoreCaptureStore(adminDb),
    assistants: createFirestoreAssistantStore(adminDb),
    // Reaching 80% or 100% of a cap alerts the owner, once per level per month.
    spend: createAlertingSpendGuard(),
    generate: async ({ system, prompt }) => {
      const result = await aiCompletionService.generateObject({
        task: "workflow_reasoning",
        schema: DistillationSchema,
        system,
        prompt,
        timeoutMs: 45_000,
        maxCostTier: "low",
        cache: false,
      });
      return result.object;
    },
    now: () => new Date(),
    newId: () => randomUUID(),
  });
}
