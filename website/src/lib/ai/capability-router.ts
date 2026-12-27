import {
  BUSINESS_CAPABILITIES,
  extractCapabilitiesFromMcpTool,
  type BusinessCapability,
} from "./mcp/capability-graph";

export type RearvyToolSource = "native" | "mcp" | "connector" | "browser" | "desktop";

export interface CapabilityToolCandidate {
  name: string;
  description?: string | null;
  source?: RearvyToolSource;
  providerId?: string | null;
  providerName?: string | null;
  capabilities?: BusinessCapability[];
  isAvailable?: boolean;
  sourceOfTruth?: boolean;
  requiresApproval?: boolean;
}

export interface CapabilityRoutingOptions {
  taskText: string;
  candidates: CapabilityToolCandidate[];
  preferredToolNames?: string[];
  preferredProviderIds?: string[];
  maxCapabilities?: number;
  maxAlternatives?: number;
}

export interface RequiredCapabilityMatch {
  capability: BusinessCapability;
  score: number;
  reasons: string[];
}

export interface ScoredCapabilityTool {
  candidate: CapabilityToolCandidate;
  capability: BusinessCapability;
  score: number;
  reasons: string[];
}

export interface CapabilityToolSelection {
  capability: RequiredCapabilityMatch;
  selectedTool: ScoredCapabilityTool | null;
  fallbacks: ScoredCapabilityTool[];
}

export interface CapabilityRoutingDecision {
  taskText: string;
  requiredCapabilities: RequiredCapabilityMatch[];
  selections: CapabilityToolSelection[];
}

const MATCH_TOKEN_PATTERN = /[a-z0-9]+/g;
const IGNORED_MATCH_TOKENS = new Set([
  "a",
  "an",
  "and",
  "are",
  "can",
  "do",
  "for",
  "from",
  "get",
  "how",
  "i",
  "in",
  "is",
  "it",
  "me",
  "my",
  "of",
  "on",
  "please",
  "the",
  "this",
  "to",
  "use",
  "what",
  "with",
  "you",
  "your",
]);

const WEAK_CAPABILITY_KEYWORDS = new Set([
  "analyze",
  "check",
  "create",
  "find",
  "get",
  "list",
  "look",
  "lookup",
  "manage",
  "read",
  "search",
  "send",
  "update",
  "use",
]);

function matchTokens(value: string): Set<string> {
  return new Set(
    (value.toLowerCase().match(MATCH_TOKEN_PATTERN) ?? []).filter(
      (token) => token.length > 1 && !IGNORED_MATCH_TOKENS.has(token)
    )
  );
}

function tokenMatches(left: string, right: string): boolean {
  return (
    left === right ||
    (left.length > 3 && right === `${left}s`) ||
    (right.length > 3 && left === `${right}s`)
  );
}

function tokensOverlap(left: Set<string>, right: Set<string>): string[] {
  return [...left].filter((leftToken) =>
    [...right].some((rightToken) => tokenMatches(leftToken, rightToken))
  );
}

function keywordMatchesTask(keyword: string, taskTokens: Set<string>): boolean {
  const keywordTokens = matchTokens(keyword);
  if (keywordTokens.size === 0) return false;

  const matches = tokensOverlap(keywordTokens, taskTokens);
  // A multi-word domain such as "real estate" should not match on one generic
  // word, so every word must be present. Single-word keywords remain useful
  // for domains such as email or CRM. Requiring every word also keeps the
  // strong-match test in inferRequiredCapabilities honest: a keyword such as
  // "send_email" can no longer count as a domain match on "send" alone.
  return matches.length === keywordTokens.size;
}

function sourceForToolName(toolName: string): RearvyToolSource {
  if (toolName.toLowerCase().startsWith("ext_")) return "connector";
  if (toolName.toLowerCase().startsWith("mcp_")) return "mcp";
  if (
    /^(runBrowserTask|controlBrowserSession|stopBrowserSession|requestBrowserConnection|firecrawlInteract|searchWeb|fetchWebPage|readChannel|getChannelStatus)$/i.test(
      toolName
    )
  ) {
    return "browser";
  }
  if (/workflow|terminal|directory|clipboard|mouse|keyboard/i.test(toolName)) {
    return "desktop";
  }
  return "native";
}

function explicitOrInferredCapabilities(candidate: CapabilityToolCandidate): {
  capabilities: BusinessCapability[];
  isExplicit: boolean;
} {
  const explicit = Array.from(new Set(candidate.capabilities ?? [])).filter(
    (capability): capability is BusinessCapability => capability in BUSINESS_CAPABILITIES
  );
  if (explicit.length > 0) {
    return { capabilities: explicit, isExplicit: true };
  }

  return {
    capabilities: extractCapabilitiesFromMcpTool(candidate.name, candidate.description ?? ""),
    isExplicit: false,
  };
}

/**
 * Infers every meaningful capability in a task instead of forcing a request
 * into one category. This is what lets Rearvy compose, for example, CRM data
 * retrieval with an email draft or a web search with a document export.
 */
export function inferRequiredCapabilities(
  taskText: string,
  maxCapabilities = 5
): RequiredCapabilityMatch[] {
  const taskTokens = matchTokens(taskText);
  if (taskTokens.size === 0) return [];

  const matches = Object.values(BUSINESS_CAPABILITIES)
    .map((definition) => {
      const keywordMatches = definition.keywords.filter((keyword) =>
        keywordMatchesTask(keyword, taskTokens)
      );
      const strongMatches = keywordMatches.filter((keyword) =>
        [...matchTokens(keyword)].some((token) => !WEAK_CAPABILITY_KEYWORDS.has(token))
      );
      const score = keywordMatches.length * 10 + strongMatches.length * 8;

      return {
        capability: definition.type,
        score,
        strongMatches,
        keywordMatches,
      };
    })
    .filter((entry) => entry.score > 0)
    .sort(
      (left, right) =>
        right.score - left.score || left.capability.localeCompare(right.capability)
    );

  // Generic verbs such as "search", "create", or "send" should not cause a
  // second unrelated capability to be selected when a domain term is present.
  const strongMatches = matches.filter((entry) => entry.strongMatches.length > 0);
  const usableMatches = strongMatches.length > 0 ? strongMatches : matches;

  return usableMatches.slice(0, Math.max(1, maxCapabilities)).map((entry) => ({
    capability: entry.capability,
    score: entry.score,
    reasons: [
      `Task terms match ${entry.capability}`,
      ...(entry.strongMatches.length > 0
        ? [`Domain terms: ${entry.strongMatches.slice(0, 4).join(", ")}`]
        : []),
    ],
  }));
}

export function scoreCapabilityTool(
  candidate: CapabilityToolCandidate,
  capability: BusinessCapability,
  taskText: string,
  options: Pick<CapabilityRoutingOptions, "preferredToolNames" | "preferredProviderIds"> = {}
): ScoredCapabilityTool {
  const reasons: string[] = [];
  if (candidate.isAvailable === false) {
    return { candidate, capability, score: 0, reasons: ["Tool is unavailable"] };
  }

  const { capabilities, isExplicit } = explicitOrInferredCapabilities(candidate);
  if (!capabilities.includes(capability)) {
    return {
      candidate,
      capability,
      score: 0,
      reasons: [`Tool does not provide ${capability}`],
    };
  }

  let score = isExplicit ? 100 : 60;
  reasons.push(
    isExplicit
      ? `Tool explicitly declares ${capability}`
      : `Tool is inferred to provide ${capability} from its name and description`
  );

  const taskTokens = matchTokens(taskText);
  const candidateTokens = matchTokens(
    [candidate.name, candidate.providerId ?? "", candidate.providerName ?? "", candidate.description ?? ""].join(
      " "
    )
  );
  const matchedTaskTokens = tokensOverlap(taskTokens, candidateTokens);
  if (matchedTaskTokens.length > 0) {
    score += Math.min(matchedTaskTokens.length * 5, 30);
    reasons.push(`Matches request terms: ${matchedTaskTokens.slice(0, 5).join(", ")}`);
  }

  if (options.preferredToolNames?.includes(candidate.name)) {
    score += 45;
    reasons.push("Matches the user's preferred tool");
  }
  if (candidate.providerId && options.preferredProviderIds?.includes(candidate.providerId)) {
    score += 35;
    reasons.push("Matches the user's preferred provider");
  }
  if (candidate.sourceOfTruth) {
    score += 12;
    reasons.push("Marked as a source of truth");
  }

  return { candidate, capability, score, reasons };
}

function stableCandidateKey(entry: ScoredCapabilityTool): string {
  return [
    entry.candidate.providerId ?? "",
    entry.candidate.name,
    entry.candidate.source ?? "native",
  ].join(":");
}

/**
 * Resolves the best available tool for every capability implied by a task.
 * The result intentionally keeps fallbacks: a provider can be unavailable at
 * execution time, and a multi-step task may need more than one capability.
 */
export function resolveCapabilityTools(
  options: CapabilityRoutingOptions
): CapabilityRoutingDecision {
  const requiredCapabilities = inferRequiredCapabilities(
    options.taskText,
    options.maxCapabilities ?? 5
  );

  const selections = requiredCapabilities.map((capability) => {
    const ranked = options.candidates
      .map((candidate) =>
        scoreCapabilityTool(candidate, capability.capability, options.taskText, options)
      )
      .filter((entry) => entry.score > 0)
      .sort(
        (left, right) =>
          right.score - left.score ||
          stableCandidateKey(left).localeCompare(stableCandidateKey(right))
      );

    return {
      capability,
      selectedTool: ranked[0] ?? null,
      fallbacks: ranked.slice(1, 1 + (options.maxAlternatives ?? 2)),
    };
  });

  return {
    taskText: options.taskText,
    requiredCapabilities,
    selections,
  };
}

/** Builds routing candidates from the tools currently exposed to the model. */
export function buildCapabilityToolCandidates(
  tools: Record<string, unknown>
): CapabilityToolCandidate[] {
  return Object.entries(tools).map(([name, value]) => {
    const tool = value as { description?: unknown } | null;
    const description = typeof tool?.description === "string" ? tool.description : "";
    return {
      name,
      description,
      source: sourceForToolName(name),
      providerId: name.toLowerCase().startsWith("ext_") || name.toLowerCase().startsWith("mcp_")
        ? name.split("_")[1] ?? null
        : null,
    };
  });
}

/**
 * Produces a short, safe system-prompt addition. It contains tool names and
 * routing decisions only; third-party descriptions are never copied into the
 * model instruction as trusted text.
 */
export function buildCapabilityRoutingContext(
  taskText: string,
  tools: Record<string, unknown>,
  options: Pick<CapabilityRoutingOptions, "preferredToolNames" | "preferredProviderIds"> = {}
): string {
  const decision = resolveCapabilityTools({
    taskText,
    candidates: buildCapabilityToolCandidates(tools),
    ...options,
  });

  if (decision.requiredCapabilities.length === 0) {
    return "[Rearvy Tool Router]\nNo specific capability was confidently inferred. Use the narrowest available tool that matches the user's exact request, and ask a focused question if the request is ambiguous.";
  }

  const lines = [
    "[Rearvy Tool Router]",
    `Required capabilities: ${decision.requiredCapabilities
      .map((entry) => entry.capability)
      .join(" -> ")}.`,
  ];

  for (const selection of decision.selections) {
    const selected = selection.selectedTool;
    if (!selected) {
      lines.push(
        `- ${selection.capability.capability}: no enabled tool is available. Do not pretend it is connected; explain what setup is missing.`
      );
      continue;
    }

    const source = selected.candidate.source ?? "native";
    const fallbackNames = selection.fallbacks.map((entry) => entry.candidate.name);
    lines.push(
      `- ${selection.capability.capability}: prefer ${selected.candidate.name} (${source})${
        fallbackNames.length > 0 ? `; fallbacks: ${fallbackNames.join(", ")}` : ""
      }.`
    );
  }

  lines.push(
    "Use the selected tool only for its matching capability. For multi-capability requests, complete read/lookup steps before drafting or changing external state, and preserve every existing approval gate."
  );
  return lines.join("\n");
}
