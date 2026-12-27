import type { WorkMissionRiskClass } from "@/lib/firebase/schema";

/**
 * The owner's own limits on what their workers may do.
 *
 * Boundaries sit on top of the mission contract and the platform safety floor
 * and can only make execution stricter. A rule either refuses an action
 * outright (`deny`) or forces it to wait for the owner's exact approval
 * (`require_approval`); there is deliberately no "allow", because nothing a
 * user rule says may let an action past the contract or the floor.
 *
 * A rule matches an action when every matcher group it fills in matches (the
 * groups are ANDed, the entries inside one group are ORed). A rule with no
 * matcher at all is invalid, so one can never silently apply to everything.
 */
export type BoundaryEffect = "deny" | "require_approval";

export type BoundaryRule = {
  id: string;
  label: string;
  effect: BoundaryEffect;
  enabled: boolean;
  /** Native tool names, or `server/operation` for MCP actions. `*` matches any run of characters. */
  tools: string[];
  /** Ability ids, such as `browser-operator`. */
  abilities: string[];
  risks: WorkMissionRiskClass[];
  /** Domains. `example.com` also matches `www.example.com`. */
  hosts: string[];
  /** Shell commands. `*` matches any run of characters; matching ignores case. */
  commands: string[];
  /** Path prefixes, matched on whole segments after `.` and `..` are resolved. */
  paths: string[];
  /** Roster worker ids the rule is limited to; empty means every worker. */
  coworkers: string[];
  /** The preset this rule was created from, if any. */
  preset: string | null;
};

export type BoundaryDocument = {
  user_id: string;
  version: number;
  rules: BoundaryRule[];
  updated_at: string;
};

export const BOUNDARY_RULE_LIMIT = 50;
const LABEL_MAX = 80;
const ENTRY_MAX = 200;
const ENTRIES_MAX = 25;

export class BoundaryValidationError extends Error {
  constructor(message: string, readonly status = 422) {
    super(message);
    this.name = "BoundaryValidationError";
  }
}

const RISKS: readonly WorkMissionRiskClass[] = [
  "read",
  "draft",
  "write",
  "publish",
  "financial",
  "destructive",
  "credential",
  "admin",
];

const RULE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function strings(value: unknown, field: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > ENTRIES_MAX) {
    throw new BoundaryValidationError(
      `${field} must be a list of at most ${ENTRIES_MAX} entries.`
    );
  }
  return Array.from(
    new Set(
      value.map((entry) => {
        if (typeof entry !== "string") {
          throw new BoundaryValidationError(`${field} entries must be text.`);
        }
        const text = entry.trim();
        if (!text || text.length > ENTRY_MAX || CONTROL.test(text)) {
          throw new BoundaryValidationError(
            `${field} entries must be 1 to ${ENTRY_MAX} characters.`
          );
        }
        return text;
      })
    )
  );
}

/** Lowercases and strips a scheme, wildcard prefix, port, path and trailing dot. */
export function normalizeBoundaryHost(value: string) {
  const host = value
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .replace(/^\*\./, "")
    .split(/[/?#]/, 1)[0]
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
  return host;
}

export function normalizeBoundaryRule(input: unknown): BoundaryRule {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new BoundaryValidationError("Each rule must be an object.");
  }
  const raw = input as Record<string, unknown>;

  if (typeof raw.id !== "string" || !RULE_ID.test(raw.id)) {
    throw new BoundaryValidationError("Each rule needs a valid id.");
  }
  const label = typeof raw.label === "string" ? raw.label.trim().replace(/\s+/g, " ") : "";
  if (!label || label.length > LABEL_MAX || CONTROL.test(label)) {
    throw new BoundaryValidationError(`A rule label must be 1 to ${LABEL_MAX} characters.`);
  }
  if (raw.effect !== "deny" && raw.effect !== "require_approval") {
    throw new BoundaryValidationError("A rule must either deny or require approval.");
  }

  const tools = strings(raw.tools, "Tools");
  const abilities = strings(raw.abilities, "Abilities");
  const commands = strings(raw.commands, "Commands");
  const coworkers = strings(raw.coworkers, "Workers");
  const hosts = strings(raw.hosts, "Hosts").map((host) => {
    const normalized = normalizeBoundaryHost(host);
    if (!HOST.test(normalized)) {
      throw new BoundaryValidationError(`'${host.slice(0, 60)}' is not a valid domain.`);
    }
    return normalized;
  });
  const paths = strings(raw.paths, "Paths");
  for (const path of paths) {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) {
      throw new BoundaryValidationError("Paths cannot be web addresses; use a host rule instead.");
    }
  }
  const risks = strings(raw.risks, "Risks").map((risk) => {
    if (!RISKS.includes(risk as WorkMissionRiskClass)) {
      throw new BoundaryValidationError(`'${risk.slice(0, 40)}' is not a risk class.`);
    }
    return risk as WorkMissionRiskClass;
  });

  if (
    tools.length + abilities.length + risks.length + hosts.length +
      commands.length + paths.length === 0
  ) {
    throw new BoundaryValidationError(
      "A rule must say what it applies to: a tool, ability, risk, host, command or path."
    );
  }

  return {
    id: raw.id,
    label,
    effect: raw.effect,
    enabled: raw.enabled !== false,
    tools,
    abilities,
    risks,
    hosts: Array.from(new Set(hosts)),
    commands,
    paths,
    coworkers,
    preset: typeof raw.preset === "string" && RULE_ID.test(raw.preset) ? raw.preset : null,
  };
}

export function normalizeBoundaryRules(input: unknown): BoundaryRule[] {
  if (!Array.isArray(input)) {
    throw new BoundaryValidationError("Rules must be a list.");
  }
  if (input.length > BOUNDARY_RULE_LIMIT) {
    throw new BoundaryValidationError(`You can keep at most ${BOUNDARY_RULE_LIMIT} rules.`);
  }
  const rules = input.map(normalizeBoundaryRule);
  const ids = new Set<string>();
  for (const rule of rules) {
    if (ids.has(rule.id)) {
      throw new BoundaryValidationError(`Two rules share the id '${rule.id}'.`);
    }
    ids.add(rule.id);
  }
  return rules;
}

/** Ready-made rules a person can add with one click and then edit. */
export const BOUNDARY_PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  description: string;
  rule: Omit<BoundaryRule, "id" | "enabled" | "coworkers" | "preset">;
}> = [
  {
    id: "no-shell",
    label: "No shell commands",
    description: "Workers cannot run commands on the cloud computer or your PC.",
    rule: {
      label: "No shell commands",
      effect: "deny",
      tools: ["computerRun", "runTerminalCommand"],
      abilities: [],
      risks: [],
      hosts: [],
      commands: [],
      paths: [],
    },
  },
  {
    id: "no-file-writes",
    label: "No file writes",
    description: "Workers can read files but never save or change one.",
    rule: {
      label: "No file writes",
      effect: "deny",
      tools: ["computerWriteFile", "writeFile", "appendFile"],
      abilities: [],
      risks: [],
      hosts: [],
      commands: [],
      paths: [],
    },
  },
  {
    id: "read-only-web",
    label: "Read-only web",
    description: "Workers can search and read pages but not click, type or submit in a browser.",
    rule: {
      label: "Read-only web",
      effect: "deny",
      tools: ["runBrowserTask", "controlBrowserSession", "firecrawlInteract"],
      abilities: [],
      risks: [],
      hosts: [],
      commands: [],
      paths: [],
    },
  },
  {
    id: "ask-before-browsing",
    label: "Ask before using a browser",
    description: "Any browser session waits for your approval first.",
    rule: {
      label: "Ask before using a browser",
      effect: "require_approval",
      tools: [],
      abilities: ["browser-operator"],
      risks: [],
      hosts: [],
      commands: [],
      paths: [],
    },
  },
  {
    id: "no-money-sites",
    label: "Stay off payment sites",
    description: "Workers cannot open common payment and banking sites.",
    rule: {
      label: "Stay off payment sites",
      effect: "deny",
      tools: [],
      abilities: [],
      risks: [],
      hosts: [
        "paypal.com",
        "stripe.com",
        "wise.com",
        "venmo.com",
        "cash.app",
        "coinbase.com",
        "binance.com",
      ],
      commands: [],
      paths: [],
    },
  },
  {
    id: "email-read-only",
    label: "Email: read and draft only",
    description: "Workers can read your mail and write drafts, but can never send anything from your account.",
    rule: {
      label: "Email: read and draft only",
      effect: "deny",
      tools: ["sendGmailMessage"],
      abilities: [],
      risks: [],
      hosts: [],
      commands: [],
      paths: [],
    },
  },
  {
    id: "calendar-read-only",
    label: "Calendar: read only",
    description: "Workers can look at your calendar and find free time, but never create or change an event.",
    rule: {
      label: "Calendar: read only",
      effect: "deny",
      tools: ["createCalendarEvent", "updateCalendarEvent"],
      abilities: [],
      risks: [],
      hosts: [],
      commands: [],
      paths: [],
    },
  },
  {
    id: "no-posting",
    label: "No posting to chat or notes apps",
    description: "Workers cannot post to Slack or create or edit pages in Notion and Google Drive.",
    rule: {
      label: "No posting to chat or notes apps",
      effect: "deny",
      tools: ["sendSlackMessage", "createNotionPage", "updateNotionPage", "createGoogleDriveFile"],
      abilities: [],
      risks: [],
      hosts: [],
      commands: [],
      paths: [],
    },
  },
  {
    id: "keep-memory",
    label: "Do not change what you remember",
    description: "Workers cannot save new memories about you.",
    rule: {
      label: "Do not change what you remember",
      effect: "deny",
      tools: ["saveMemory"],
      abilities: [],
      risks: [],
      hosts: [],
      commands: [],
      paths: [],
    },
  },
  {
    id: "no-destructive-shell",
    label: "Block risky commands",
    description: "Workers cannot run commands that delete data or fetch and run code.",
    rule: {
      label: "Block risky commands",
      effect: "deny",
      tools: [],
      abilities: [],
      risks: [],
      hosts: [],
      commands: ["rm *", "*sudo *", "*| sh*", "*| bash*", "dd *", "mkfs*", "chmod -R *", "* > /dev/*"],
      paths: [],
    },
  },
];
