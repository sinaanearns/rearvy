"use strict";

/**
 * The on-device rules for Work Twin capture: who may be observed, what is
 * masked before anything is stored, and how long raw events live.
 *
 * This is the desktop's own copy of website/src/lib/capture (policy.ts,
 * redact.ts, retention.ts), because the two packages do not share code. The
 * server re-checks with the TypeScript version; both are tested against the
 * same cases, so a change must be made in both places.
 */

const REDACTED = "[redacted]";

const ALWAYS_EXCLUDED_APPS = [
  "1password",
  "bitwarden",
  "keepass",
  "lastpass",
  "dashlane",
  "authenticator",
  "windows security",
  "credential manager",
  "banking",
  "bank",
  "paypal",
  "whatsapp",
  "signal",
  "telegram",
  "messenger",
];

function normalizeAppName(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/\.exe$/, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isExcludedApp(appName, ...extraLists) {
  const app = normalizeAppName(appName);
  if (!app) return true; // an unidentifiable app is never captured
  const patterns = [...ALWAYS_EXCLUDED_APPS, ...extraLists.flatMap((list) => (Array.isArray(list) ? list : []))].map(
    normalizeAppName
  );
  return patterns.some((pattern) => pattern.length > 0 && (app === pattern || app.includes(pattern)));
}

/** Capture runs only if the business enabled it, the person acknowledged the current notice, it is not paused, and the app is not excluded. */
function evaluateCapture({ business, person, appName, now }) {
  if (!business || !business.enabled) return { capture: false, reason: "business-disabled" };
  const acknowledged = person ? person.acknowledgedNoticeVersion : null;
  if (typeof acknowledged !== "number" || acknowledged < business.noticeVersion) {
    return { capture: false, reason: "notice-not-acknowledged" };
  }
  if (person.pausedUntil && Date.parse(person.pausedUntil) > now.getTime()) {
    return { capture: false, reason: "paused" };
  }
  if (isExcludedApp(appName, business.excludedApps, person.excludedApps)) {
    return { capture: false, reason: "excluded-app" };
  }
  return { capture: true };
}

function passesLuhn(digits) {
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let value = digits.charCodeAt(index) - 48;
    if (value < 0 || value > 9) return false;
    if (double) {
      value *= 2;
      if (value > 9) value -= 9;
    }
    sum += value;
    double = !double;
  }
  return sum > 0 && sum % 10 === 0;
}

const CARD_CANDIDATE = /\b\d(?:[ -]?\d){12,18}\b/g;
const PRIVATE_KEY_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const BEARER = /\b(Bearer)\s+[A-Za-z0-9._~+/-]{12,}=*/gi;
const KNOWN_TOKENS =
  /\b(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})\b/g;
const SECRET_ASSIGNMENT =
  /\b([A-Za-z0-9_.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|auth)[A-Za-z0-9_.-]*)(\s*[:=]\s*)(?!Bearer\s)("[^"\n]*"|'[^'\n]*'|[^\s,;"'&]+)/gi;
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi;
const SECRET_QUERY = /([?&](?:token|access_token|api_key|apikey|key|password|secret|auth|code)=)[^&\s#]+/gi;
const US_SSN = /\b\d{3}-\d{2}-\d{4}\b/g;

function redactText(input) {
  return String(input)
    .replace(PRIVATE_KEY_BLOCK, REDACTED)
    .replace(URL_CREDENTIALS, `$1${REDACTED}@`)
    .replace(BEARER, `$1 ${REDACTED}`)
    .replace(KNOWN_TOKENS, REDACTED)
    .replace(SECRET_ASSIGNMENT, `$1$2${REDACTED}`)
    .replace(SECRET_QUERY, `$1${REDACTED}`)
    .replace(US_SSN, REDACTED)
    .replace(CARD_CANDIDATE, (match) => {
      const digits = match.replace(/[ -]/g, "");
      return digits.length >= 13 && digits.length <= 19 && passesLuhn(digits) ? REDACTED : match;
    });
}

const PRIVATE_PATH_SEGMENTS = new Set([
  ".ssh",
  ".aws",
  ".gnupg",
  ".kube",
  ".config",
  "appdata",
  "passwords",
  "credentials",
  "secrets",
  "wallet",
]);
const SECRET_FILE_NAME = /(^|[._-])(env|pem|key|keystore|kdbx|p12|pfx|secret|secrets|credentials|id_rsa|id_ed25519)($|[._-])/i;

function sanitizeFilePath(rawPath) {
  const unified = String(rawPath).replace(/\\/g, "/");
  const segments = unified.split("/").filter(Boolean);
  const lower = segments.map((segment) => segment.toLowerCase());
  if (lower.some((segment) => PRIVATE_PATH_SEGMENTS.has(segment))) return "[private file]";
  const fileName = segments[segments.length - 1] || "";
  if (SECRET_FILE_NAME.test(fileName)) return "[private file]";

  const usersIndex = lower.indexOf("users");
  const home = lower.indexOf("home");
  const profileIndex = usersIndex >= 0 ? usersIndex : home;
  const kept =
    profileIndex >= 0 ? segments.slice(profileIndex + 2) : segments.filter((segment) => !/^[a-z]:$/i.test(segment));
  return redactText(kept.join("/")) || "[private file]";
}

function sanitizeWindowTitle(title, maxLength = 120) {
  const redacted = redactText(String(title).replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim());
  return redacted.length > maxLength ? `${redacted.slice(0, maxLength - 1)}…` : redacted;
}

const MAX_RAW_AGE_HOURS = 72;

/** IDs of raw events to delete: already distilled, older than the maximum age, or unreadable. */
function rawEventsToDelete({ events, distilledThrough, now }) {
  const watermark = distilledThrough ? Date.parse(distilledThrough) : Number.NEGATIVE_INFINITY;
  const cutoff = now.getTime() - MAX_RAW_AGE_HOURS * 3_600_000;
  return events
    .filter((event) => {
      const at = Date.parse(event.capturedAt);
      if (Number.isNaN(at)) return true;
      return at <= watermark || at < cutoff;
    })
    .map((event) => event.id);
}

module.exports = {
  ALWAYS_EXCLUDED_APPS,
  MAX_RAW_AGE_HOURS,
  REDACTED,
  evaluateCapture,
  isExcludedApp,
  normalizeAppName,
  passesLuhn,
  rawEventsToDelete,
  redactText,
  sanitizeFilePath,
  sanitizeWindowTitle,
};
