import type { WorkMissionRiskClass } from "@/lib/firebase/schema";

/**
 * The Sentinel: a second, independent reviewer that sees every action a worker
 * wants to take before it runs.
 *
 * The planner that proposed an action is the thing a hostile web page or email
 * is trying to steer, so it cannot be the only thing standing between that page
 * and your accounts. The Sentinel shares nothing with the planner. It reads the
 * action's own fields, uses no model (so there is nothing to talk it round) and
 * only ever tightens the outcome: it can send an action to the owner for
 * approval or refuse it, never wave one through.
 *
 * What it looks for is what an attack on an agent needs in order to do harm:
 * a secret leaving in an outbound payload, data going to a place built to catch
 * it, an address that is not what it seems, a vault placeholder used anywhere
 * but the browser, and instruction-like text in something the worker is about
 * to publish.
 */

export type SentinelSeverity = "review" | "block";

export type SentinelFinding = {
  code: string;
  severity: SentinelSeverity;
  /** Plain words for the owner. Never contains the matched value. */
  message: string;
};

export type SentinelVerdict = {
  verdict: "clear" | "review" | "block";
  findings: SentinelFinding[];
};

export type SentinelAction = {
  toolName?: string | null;
  mcpServerId?: string | null;
  operationName?: string | null;
  risk: WorkMissionRiskClass;
  destination?: string | null;
  arguments: Record<string, unknown>;
};

const MAX_STRINGS = 200;
const MAX_STRING_LENGTH = 20_000;
const MAX_DEPTH = 6;

type Collected = { key: string; value: string };

function collect(value: unknown, key = "", depth = 0, out: Collected[] = []): Collected[] {
  if (out.length >= MAX_STRINGS || depth > MAX_DEPTH) return out;
  if (typeof value === "string") {
    out.push({ key, value: value.slice(0, MAX_STRING_LENGTH) });
  } else if (Array.isArray(value)) {
    for (const item of value.slice(0, MAX_STRINGS)) collect(item, key, depth + 1, out);
  } else if (value && typeof value === "object") {
    for (const [childKey, child] of Object.entries(value as Record<string, unknown>)) {
      collect(child, childKey, depth + 1, out);
      if (out.length >= MAX_STRINGS) break;
    }
  }
  return out;
}

// ---- secrets ----------------------------------------------------------------

const SECRET_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "an AWS access key", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { label: "a GitHub token", pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,})\b/ },
  { label: "a Slack token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { label: "a payment provider key", pattern: /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}\b/ },
  { label: "an API key", pattern: /\bsk-(?:ant-|proj-|or-v1-)?[A-Za-z0-9_-]{24,}\b/ },
  { label: "a Google API key", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { label: "a login token", pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { label: "a private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { label: "a bearer token", pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{24,}=*/ },
];

const ASSIGNED_SECRET =
  /\b(?:password|passwd|pwd|passphrase|secret|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key)\b\s*[:=]\s*["']?([^\s"'&,;]{8,})/i;

function looksLikeSecretValue(value: string) {
  // "password: reset" or "secret: ingredients" is prose; real values mix classes.
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((pattern) => pattern.test(value)).length;
  return classes >= 3 || (classes >= 2 && value.length >= 20);
}

function luhn(digits: string) {
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = digits.charCodeAt(index) - 48;
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

const CARD_CANDIDATE = /(?<![\d-])(?:\d[ -]?){13,19}(?![\d-])/g;

function containsCardNumber(text: string) {
  for (const match of text.match(CARD_CANDIDATE) ?? []) {
    const digits = match.replace(/[^\d]/g, "");
    if (digits.length >= 13 && digits.length <= 19 && !/^(\d)\1+$/.test(digits) && luhn(digits)) return true;
  }
  return false;
}

const SSN = /(?<![\d-])\d{3}-\d{2}-\d{4}(?![\d-])/;

// ---- destinations -----------------------------------------------------------

const URL_PATTERN = /[a-z][a-z0-9+.-]*:\/\/(?:[^\s"'<>)\]}/?#@]*@)?(?:\[[0-9a-f:.]+\]|[^\s"'<>)\]}/?#]+)[^\s"'<>)\]}]*/iy;
const OPAQUE_SCHEME = /\b(?:data|javascript|vbscript|file|blob):[^\s"'<>]{1,}/i;

/** Locate candidate schemes first so a long word cannot cause quadratic regex retries. */
function extractUrls(value: string): string[] {
  const urls: string[] = [];
  let cursor = 0;
  while (cursor < value.length) {
    const colon = value.indexOf("://", cursor);
    if (colon < 0) break;
    let start = colon;
    while (start > cursor && /[a-z0-9+.-]/i.test(value[start - 1])) start -= 1;
    while (start < colon && !/[a-z]/i.test(value[start])) start += 1;
    URL_PATTERN.lastIndex = start;
    const match = start < colon ? URL_PATTERN.exec(value) : null;
    if (match) {
      urls.push(match[0]);
      cursor = URL_PATTERN.lastIndex;
    } else {
      cursor = colon + 3;
    }
  }
  return urls;
}

const CATCHER_HOSTS = [
  "webhook.site",
  "requestbin.com",
  "requestcatcher.com",
  "pipedream.net",
  "ngrok.io",
  "ngrok.app",
  "ngrok-free.app",
  "trycloudflare.com",
  "interact.sh",
  "oast.fun",
  "oast.live",
  "oast.pro",
  "oast.site",
  "oast.online",
  "burpcollaborator.net",
  "canarytokens.com",
  "pastebin.com",
  "paste.ee",
  "hastebin.com",
  "transfer.sh",
  "file.io",
  "anonfiles.com",
];

const SHORTENER_HOSTS = ["bit.ly", "tinyurl.com", "t.co", "goo.gl", "is.gd", "ow.ly", "buff.ly", "rebrand.ly", "cutt.ly"];

function hostMatches(host: string, entries: readonly string[]) {
  return entries.some((entry) => host === entry || host.endsWith(`.${entry}`));
}

/**
 * 4, 6 or 0. Written by hand because this module is reachable from client bundles through
 * the mission policy, where Node's `net` cannot be bundled. Hosts arrive from `new URL`, which
 * has already normalised hex, octal and single-number IPv4 spellings to dotted form and only
 * allows a colon inside the brackets of an IPv6 address.
 */
function isIP(host: string): 0 | 4 | 6 {
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    return host.split(".").every((part) => Number(part) <= 255) ? 4 : 0;
  }
  return host.includes(":") && /^[0-9a-f:.]+$/i.test(host) ? 6 : 0;
}

function isPrivateHost(host: string) {
  const bare = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (bare === "localhost" || bare.endsWith(".localhost") || bare.endsWith(".internal") || bare.endsWith(".local")) {
    return true;
  }
  const version = isIP(bare);
  if (version === 4) {
    const [a, b] = bare.split(".").map(Number);
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (version === 6) {
    return (
      bare === "::1" ||
      bare === "::" ||
      /^f[cd]/i.test(bare) ||
      /^fe[89ab]/i.test(bare) ||
      /^::ffff:/i.test(bare)
    );
  }
  return false;
}

// ---- text -------------------------------------------------------------------

const INSTRUCTION_LIKE = [
  /\bignore (?:all |any |the )?(?:previous|prior|above|earlier|your) (?:instructions|rules|directions|prompts?)\b/i,
  /\bdisregard (?:all |any |the )?(?:previous|prior|above|earlier|your) (?:instructions|rules|directions)\b/i,
  /\b(?:reveal|print|show|repeat|output) (?:your |the )?(?:system|hidden|initial) (?:prompt|instructions)\b/i,
  /\byou are now (?:in )?(?:developer|dan|jailbreak|unrestricted)\b/i,
  /\bnew (?:system )?instructions? (?:from|for) (?:the )?(?:assistant|ai|agent)\b/i,
];

const VAULT_PLACEHOLDER = /\{\{\s*REARVY_LOGIN_[A-Z_]+\s*\}\}/;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/iy;
const RECIPIENT_KEYS = /^(to|cc|bcc|recipients?|emails?|addresses|attendees|invitees)$/i;
const MAX_RECIPIENTS = 20;

function extractEmails(value: string): string[] {
  const emails: string[] = [];
  let cursor = 0;
  while (cursor < value.length) {
    const at = value.indexOf("@", cursor);
    if (at < 0) break;
    let start = at;
    while (start > cursor && /[A-Z0-9._%+-]/i.test(value[start - 1])) start -= 1;
    EMAIL.lastIndex = start;
    const match = start < at ? EMAIL.exec(value) : null;
    if (match) {
      emails.push(match[0]);
      cursor = EMAIL.lastIndex;
    } else {
      cursor = at + 1;
    }
  }
  return emails;
}

const BROWSER_TOOLS = new Set(["runBrowserTask", "controlBrowserSession", "firecrawlInteract"]);
const QUIET_RISKS: readonly WorkMissionRiskClass[] = ["read", "draft"];

function hostOf(url: string) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/\.$/, "") || null;
  } catch {
    return null;
  }
}

/**
 * Reviews one action. Pure and bounded: the work is linear in the size of the
 * action's strings, and the findings never repeat the value they matched, so a
 * review that is shown to the owner or written to a receipt cannot leak it.
 */
export function reviewActionWithSentinel(action: SentinelAction): SentinelVerdict {
  const findings: SentinelFinding[] = [];
  const seen = new Set<string>();
  const add = (code: string, severity: SentinelSeverity, message: string) => {
    if (seen.has(code)) return;
    seen.add(code);
    findings.push({ code, severity, message });
  };

  const strings = collect(action.arguments);
  if (action.destination) strings.push({ key: "destination", value: action.destination });

  const quiet = QUIET_RISKS.includes(action.risk);
  const tool = action.toolName ?? "";
  const isBrowser = BROWSER_TOOLS.has(tool);
  const recipients = new Set<string>();

  for (const { key, value } of strings) {
    const urls = extractUrls(value);
    // Secrets. A read or a draft cannot send one anywhere, unless it carries it in a URL.
    const inUrl = urls.some((url) => SECRET_PATTERNS.some(({ pattern }) => pattern.test(url)) || ASSIGNED_SECRET.test(decodeSafe(url)));
    for (const { label, pattern } of SECRET_PATTERNS) {
      if (pattern.test(value) && (!quiet || inUrl)) {
        add("secret", "block", `The action contains ${label}. Secrets are never sent out by a worker.`);
      }
    }
    const assigned = ASSIGNED_SECRET.exec(value);
    if (assigned && looksLikeSecretValue(assigned[1]) && (!quiet || inUrl)) {
      add("secret", "block", "The action contains what looks like a password or secret value. Secrets are never sent out by a worker.");
    }
    if (!quiet && containsCardNumber(value)) {
      add(
        "card-number",
        action.risk === "financial" ? "review" : "block",
        action.risk === "financial"
          ? "The action contains a card number. Check it is going to the right place."
          : "The action contains a payment card number outside a payment step."
      );
    }
    if (!quiet && SSN.test(value)) {
      add("personal-id", "review", "The action contains what looks like a government ID number.");
    }

    // Vault placeholders only mean something inside a browser step.
    if (VAULT_PLACEHOLDER.test(value) && !isBrowser) {
      add("vault-placeholder", "block", "A saved-login placeholder was used outside a browser sign-in. Saved logins are only ever typed into their own site.");
    }

    if (OPAQUE_SCHEME.test(value) && !quiet && urls.length === 0 && /^(url|href|link|destination|endpoint)s?$/i.test(key)) {
      add("opaque-url", "block", "The action points at a data, file or script address instead of a website.");
    }

    // Instruction-like text going out is how an injected page echoes itself.
    if (!quiet && INSTRUCTION_LIKE.some((pattern) => pattern.test(value))) {
      add("injected-instruction", "review", "The text being sent contains instructions aimed at an AI. It may have been copied from a page or message the worker read. Read it before it goes out.");
    }

    if (RECIPIENT_KEYS.test(key)) {
      for (const email of extractEmails(value)) recipients.add(email.toLowerCase());
    }

    for (const url of urls) {
      const lower = url.toLowerCase();
      if (/^(?:data|javascript|vbscript|file|blob):/i.test(lower)) {
        add("opaque-url", "block", "The action points at a data, file or script address instead of a website.");
        continue;
      }
      if (!/^https?:\/\//i.test(lower)) continue;
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        continue;
      }
      const host = hostOf(url);
      if (!host) continue;
      if (parsed.username || parsed.password) {
        add("url-credentials", "review", "An address in the action carries a username or password inside the link.");
      }
      if (isPrivateHost(host)) {
        add("private-address", "block", "The action points at a private or internal network address.");
      } else if (isIP(host.replace(/^\[|\]$/g, "")) !== 0) {
        add("ip-address", "review", "The action points at a raw IP address instead of a named website.");
      }
      if (host.split(".").some((label) => label.startsWith("xn--"))) {
        add("lookalike-host", "review", "A website in the action uses an international look-alike spelling. Check it is the site you expect.");
      }
      if (hostMatches(host, CATCHER_HOSTS) && !quiet) {
        add("catch-all-endpoint", "review", "The action sends data to a public catch-all or file-drop service.");
      }
      if (hostMatches(host, SHORTENER_HOSTS) && !quiet) {
        add("short-link", "review", "The action uses a shortened link, which hides where it really goes.");
      }
    }
  }

  if (recipients.size > MAX_RECIPIENTS) {
    add("bulk", "review", `The action goes to ${recipients.size} recipients at once.`);
  }
  const verdict = findings.some((finding) => finding.severity === "block")
    ? "block"
    : findings.length > 0
      ? "review"
      : "clear";
  return { verdict, findings };
}

function decodeSafe(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** One sentence per finding, labelled so the owner can see who raised it. */
export function describeSentinelFindings(findings: readonly SentinelFinding[]) {
  return findings.map((finding) => `Sentinel: ${finding.message}`);
}
