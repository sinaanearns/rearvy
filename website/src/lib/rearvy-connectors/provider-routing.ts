import type { BusinessCapability } from "@/lib/capabilities/business-capabilities";
import { BUSINESS_CAPABILITIES } from "@/lib/ai/mcp/capability-graph";
import type { ConnectorCapability } from "./manifest";

export type ConnectorProviderCandidate = {
  installationId: string;
  connectorId: string;
  connectorVersion: string;
  displayName: string;
  externalAccountLabel?: string | null;
  capability: ConnectorCapability;
};

export type ConnectorProviderRoutingOptions = {
  requiredCapability: BusinessCapability;
  taskText?: string;
  preferredConnectorId?: string | null;
  preferredInstallationId?: string | null;
};

export type ScoredConnectorProvider = {
  candidate: ConnectorProviderCandidate;
  score: number;
  reasons: string[];
};

export type ConnectorProviderResolution = {
  selectedProvider: ScoredConnectorProvider | null;
  fallbacks: ScoredConnectorProvider[];
};

const MATCH_TOKEN_PATTERN = /[a-z0-9]+/g;
const IGNORED_MATCH_TOKENS = new Set([
  "a",
  "an",
  "and",
  "for",
  "from",
  "in",
  "of",
  "on",
  "the",
  "to",
  "with",
]);

function matchTokens(value: string) {
  return new Set(
    (value.toLowerCase().match(MATCH_TOKEN_PATTERN) ?? []).filter(
      (token) => token.length > 1 && !IGNORED_MATCH_TOKENS.has(token)
    )
  );
}

function tokensOverlap(left: Set<string>, right: Set<string>) {
  return [...left].some((leftToken) =>
    [...right].some(
      (rightToken) =>
        leftToken === rightToken ||
        (leftToken.length > 3 && rightToken === `${leftToken}s`) ||
        (rightToken.length > 3 && leftToken === `${rightToken}s`)
    )
  );
}

function candidateTokens(candidate: ConnectorProviderCandidate) {
  return matchTokens(
    [
      candidate.connectorId,
      candidate.displayName,
      candidate.externalAccountLabel ?? "",
      candidate.capability.id,
      candidate.capability.name,
      candidate.capability.description,
    ].join(" ")
  );
}

/**
 * Scores one installed connector capability for a semantic business task.
 * Explicit manifest metadata is the strongest signal; text matching is only a
 * tie-breaker, so a CRM is not accidentally selected because its description
 * happens to mention the word "email".
 */
export function scoreConnectorProvider(
  candidate: ConnectorProviderCandidate,
  options: ConnectorProviderRoutingOptions
): ScoredConnectorProvider {
  const reasons: string[] = [];
  const declaresCapability = candidate.capability.businessCapabilities.includes(
    options.requiredCapability
  );

  if (!declaresCapability) {
    return { candidate, score: 0, reasons: [`Does not declare ${options.requiredCapability}`] };
  }

  let score = 100;
  reasons.push(`Explicitly declares ${options.requiredCapability}`);

  const taskTokens = matchTokens(options.taskText ?? "");
  const providerTokens = candidateTokens(candidate);
  const matchedTokens = [...taskTokens].filter((token) => providerTokens.has(token));
  if (matchedTokens.length > 0) {
    score += Math.min(matchedTokens.length * 5, 25);
    reasons.push(`Matches task terms: ${matchedTokens.slice(0, 4).join(", ")}`);
  }

  if (options.preferredConnectorId && candidate.connectorId === options.preferredConnectorId) {
    score += 40;
    reasons.push("Matches the user's preferred connected app");
  }
  if (options.preferredInstallationId && candidate.installationId === options.preferredInstallationId) {
    score += 50;
    reasons.push("Matches the user's preferred account");
  }

  return { candidate, score, reasons };
}

/**
 * Resolves one best provider and preserves deterministic fallbacks. A tie is
 * broken by stable IDs, never by Firestore order or object insertion order.
 */
export function resolveBestConnectorProvider(
  candidates: ConnectorProviderCandidate[],
  options: ConnectorProviderRoutingOptions
): ConnectorProviderResolution {
  const ranked = candidates
    .map((candidate) => scoreConnectorProvider(candidate, options))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      const leftKey = `${left.candidate.connectorId}:${left.candidate.connectorVersion}:${left.candidate.installationId}:${left.candidate.capability.id}`;
      const rightKey = `${right.candidate.connectorId}:${right.candidate.connectorVersion}:${right.candidate.installationId}:${right.candidate.capability.id}`;
      return leftKey.localeCompare(rightKey);
    });

  return {
    selectedProvider: ranked[0] ?? null,
    fallbacks: ranked.slice(1),
  };
}

/** Returns the semantic capability implied by a task, if one is unambiguous. */
export function inferConnectorBusinessCapability(taskText: string): BusinessCapability | null {
  const tokens = matchTokens(taskText);
  const matches = Object.values(BUSINESS_CAPABILITIES)
    .map((definition) => ({
      type: definition.type,
      score: definition.keywords.filter((keyword) => {
        const keywordTokens = matchTokens(keyword);
        return tokensOverlap(keywordTokens, tokens);
      }).length,
    }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score || left.type.localeCompare(right.type));

  if (!matches[0]) return null;
  if (matches[1] && matches[0].score === matches[1].score) return null;
  return matches[0].type;
}
