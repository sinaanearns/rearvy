import type { WorkMissionRiskClass } from "@/lib/firebase/schema";
import { normalizeBoundaryHost, type BoundaryRule } from "./boundary-rules";

/** What a rule can see about an action. Built only from the action's own fields. */
export type ActionFacts = {
  /** Native tool name, or `server/operation` for an MCP action. */
  tool: string;
  capability: string;
  risk: WorkMissionRiskClass;
  hosts: string[];
  commands: string[];
  paths: string[];
};

export type BoundaryDecision =
  | { decision: "allow"; rule: null; reason: null }
  | { decision: "require_approval" | "deny"; rule: BoundaryRule; reason: string };

const ALLOW: BoundaryDecision = Object.freeze({
  decision: "allow",
  rule: null,
  reason: null,
});

const MAX_STRINGS = 60;
const MAX_STRING_LENGTH = 4_000;
const MAX_DEPTH = 4;
const URL_PATTERN = /https?:\/\/[^\s"'<>)\]}]+/gi;
const COMMAND_KEYS = /^(command|cmd|script|shell|commandline|commands)$/i;
const PATH_KEYS =
  /^(path|paths|filepath|file|files|filename|dir|directory|folder|destination|dest|target|source|src|cwd)$/i;
const HOST_KEYS = /^(host|hostname|domain|domains)$/i;

type Collected = { key: string; value: string };

/** Every string in an action's arguments, with the key it sits under. Bounded. */
function collectStrings(value: unknown, key = "", depth = 0, out: Collected[] = []): Collected[] {
  if (out.length >= MAX_STRINGS || depth > MAX_DEPTH) return out;
  if (typeof value === "string") {
    out.push({ key, value: value.slice(0, MAX_STRING_LENGTH) });
  } else if (Array.isArray(value)) {
    for (const item of value.slice(0, MAX_STRINGS)) collectStrings(item, key, depth + 1, out);
  } else if (value && typeof value === "object") {
    for (const [childKey, child] of Object.entries(value as Record<string, unknown>)) {
      collectStrings(child, childKey, depth + 1, out);
      if (out.length >= MAX_STRINGS) break;
    }
  }
  return out;
}

function hostOf(url: string) {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
    return host || null;
  } catch {
    return null;
  }
}

/** Resolves `.` and `..` and slashes so `/work/../etc` is judged as `/etc`. */
export function normalizeBoundaryPath(value: string) {
  const unified = value.trim().replace(/\\/g, "/");
  const absolute = unified.startsWith("/");
  const drive = /^[a-z]:/i.exec(unified)?.[0] ?? "";
  const rest = drive ? unified.slice(drive.length) : unified;
  const segments: string[] = [];
  for (const segment of rest.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  const prefix = drive ? `${drive.toLowerCase()}/` : absolute ? "/" : "";
  return `${prefix}${segments.join("/")}`.toLowerCase();
}

export function extractActionFacts(action: {
  toolName?: string | null;
  mcpServerId?: string | null;
  operationName?: string | null;
  capabilityId: string;
  risk: WorkMissionRiskClass;
  destination?: string | null;
  arguments: Record<string, unknown>;
}): ActionFacts {
  const tool = action.toolName ?? `${action.mcpServerId ?? ""}/${action.operationName ?? ""}`;
  const hosts = new Set<string>();
  const commands: string[] = [];
  const paths: string[] = [];

  const strings = collectStrings(action.arguments);
  if (action.destination) strings.push({ key: "destination", value: action.destination });

  for (const { key, value } of strings) {
    for (const match of value.match(URL_PATTERN) ?? []) {
      const host = hostOf(match);
      if (host) hosts.add(host);
    }
    if (HOST_KEYS.test(key)) {
      const host = normalizeBoundaryHost(value);
      if (host) hosts.add(host);
    }
    if (COMMAND_KEYS.test(key)) commands.push(value.replace(/\s+/g, " ").trim());
    if (PATH_KEYS.test(key) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
      paths.push(normalizeBoundaryPath(value));
    }
  }

  return {
    tool,
    capability: action.capabilityId,
    risk: action.risk,
    hosts: Array.from(hosts),
    commands,
    paths,
  };
}

/**
 * `*` matches any run of characters, everything else is literal, and case is
 * ignored. Iterative, so a hostile pattern or input cannot blow up the stack or
 * backtrack catastrophically: the work is bounded by the two string lengths.
 */
export function globMatches(pattern: string, text: string) {
  const p = pattern.toLowerCase();
  const t = text.toLowerCase();
  let pi = 0;
  let ti = 0;
  let star = -1;
  let resume = 0;
  while (ti < t.length) {
    if (pi < p.length && p[pi] === "*") {
      star = pi;
      resume = ti;
      pi += 1;
    } else if (pi < p.length && p[pi] === t[ti]) {
      pi += 1;
      ti += 1;
    } else if (star !== -1) {
      pi = star + 1;
      resume += 1;
      ti = resume;
    } else {
      return false;
    }
  }
  while (pi < p.length && p[pi] === "*") pi += 1;
  return pi === p.length;
}

function hostMatches(entry: string, host: string) {
  return host === entry || host.endsWith(`.${entry}`);
}

function pathMatches(prefix: string, path: string) {
  const normalizedPrefix = normalizeBoundaryPath(prefix);
  if (normalizedPrefix === "" || normalizedPrefix === "/") return true;
  return path === normalizedPrefix || path.startsWith(`${normalizedPrefix}/`);
}

/** Whether every matcher group the rule fills in matches the action. */
export function ruleMatches(rule: BoundaryRule, facts: ActionFacts, coworkerId: string | null) {
  if (rule.coworkers.length > 0 && (!coworkerId || !rule.coworkers.includes(coworkerId))) {
    return false;
  }
  if (rule.tools.length > 0 && !rule.tools.some((entry) => globMatches(entry, facts.tool))) {
    return false;
  }
  if (rule.abilities.length > 0 && !rule.abilities.includes(facts.capability)) return false;
  if (rule.risks.length > 0 && !rule.risks.includes(facts.risk)) return false;
  if (
    rule.hosts.length > 0 &&
    !facts.hosts.some((host) => rule.hosts.some((entry) => hostMatches(entry, host)))
  ) {
    return false;
  }
  if (
    rule.commands.length > 0 &&
    !facts.commands.some((command) => rule.commands.some((entry) => globMatches(entry, command)))
  ) {
    return false;
  }
  if (
    rule.paths.length > 0 &&
    !facts.paths.some((path) => rule.paths.some((entry) => pathMatches(entry, path)))
  ) {
    return false;
  }
  return true;
}

/**
 * Judges an action against the owner's rules. Deny outranks require-approval,
 * and a rule that cannot be evaluated refuses rather than opens.
 */
export function evaluateBoundaries(
  rules: readonly BoundaryRule[],
  facts: ActionFacts,
  coworkerId: string | null
): BoundaryDecision {
  let approval: BoundaryDecision | null = null;
  for (const rule of rules) {
    if (!rule.enabled) continue;
    let matched: boolean;
    try {
      matched = ruleMatches(rule, facts, coworkerId);
    } catch {
      return {
        decision: "deny",
        rule,
        reason: `Your boundary "${rule.label}" could not be evaluated, so the action was refused.`,
      };
    }
    if (!matched) continue;
    if (rule.effect === "deny") {
      return {
        decision: "deny",
        rule,
        reason: `Blocked by your boundary "${rule.label}".`,
      };
    }
    approval ??= {
      decision: "require_approval",
      rule,
      reason: `Your boundary "${rule.label}" requires your approval for this.`,
    };
  }
  return approval ?? ALLOW;
}
