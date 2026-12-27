import {
  inferRequiredCapabilities,
  type RequiredCapabilityMatch,
} from "@/lib/ai/capability-router";
import type { BusinessCapability } from "@/lib/capabilities/business-capabilities";
import type { ApprovedAppCatalogEntry } from "./approved-apps";

export type ApprovedAppRecommendation = {
  app: ApprovedAppCatalogEntry;
  matchedCapabilities: BusinessCapability[];
  score: number;
};

function declaredCapabilities(app: ApprovedAppCatalogEntry) {
  return new Set(
    app.manifest.capabilities.flatMap((capability) => capability.businessCapabilities)
  );
}

function scoreAppForCapabilities(
  app: ApprovedAppCatalogEntry,
  requiredCapabilities: RequiredCapabilityMatch[]
) {
  const declared = declaredCapabilities(app);
  const matchedCapabilities = requiredCapabilities
    .filter((entry) => declared.has(entry.capability))
    .map((entry) => entry.capability);

  if (matchedCapabilities.length === 0) {
    return { matchedCapabilities, score: 0 };
  }

  // Each explicit manifest capability outranks incidental name matching. The
  // catalog can therefore choose accurately without feeding publisher prose
  // into the model as instructions.
  const score = requiredCapabilities.reduce(
    (total, entry) => total + (declared.has(entry.capability) ? entry.score * 100 : 0),
    0
  );

  return { matchedCapabilities, score };
}

/** Finds the small set of admin-approved apps that can satisfy this task. */
export function recommendApprovedApps(
  taskText: string,
  apps: ApprovedAppCatalogEntry[],
  maxResults = 5
): ApprovedAppRecommendation[] {
  const requiredCapabilities = inferRequiredCapabilities(taskText);
  if (requiredCapabilities.length === 0) return [];

  return apps
    .map((app) => {
      const { matchedCapabilities, score } = scoreAppForCapabilities(app, requiredCapabilities);
      return { app, matchedCapabilities, score };
    })
    .filter((entry) => entry.score > 0)
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.app.manifest.displayName.localeCompare(right.app.manifest.displayName)
    )
    .slice(0, Math.max(1, maxResults));
}

/** Avoids a catalog read for normal chat turns that imply no external capability. */
export function taskMayNeedApprovedApps(taskText: string) {
  return inferRequiredCapabilities(taskText).length > 0;
}

/**
 * A bounded, trusted context sent to chat. It names only published app records
 * and declared capabilities—not publisher descriptions or arbitrary tool
 * responses—so catalog content cannot instruct the model.
 */
export function buildApprovedAppRoutingContext(
  taskText: string,
  apps: ApprovedAppCatalogEntry[]
) {
  const recommendations = recommendApprovedApps(taskText, apps, 4);
  if (recommendations.length === 0) return "";

  const lines = [
    "[Rearvy Approved Apps]",
    "These third-party apps were approved by Rearvy admin for the requested capabilities:",
    ...recommendations.map((recommendation) => {
      const app = recommendation.app;
      return `- ${app.manifest.displayName}: ${recommendation.matchedCapabilities.join(
        ", "
      )}; open /apps?app=${encodeURIComponent(app.id)}.`;
    }),
    "Recommend an app only when it appears above. Do not claim it is already connected or that it can bypass the provider's sign-in requirements.",
    "If the user wants to use one, link to its /apps path and explain that connection uses the provider's own consent screen. Never say Rearvy automatically shares the user's email, credentials, or data with a publisher.",
  ];

  return lines.join("\n");
}
