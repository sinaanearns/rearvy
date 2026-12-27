/**
 * On-device redaction. Everything captured passes through here before it is
 * stored or uploaded, so secrets never leave the person's computer.
 */

export const REDACTED = "[redacted]";

/** Luhn check, so only real card numbers are masked and ordinary numbers are left alone. */
export function passesLuhn(digits: string): boolean {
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

/** Masks secrets and payment/identity numbers in free text. Safe to call on already-redacted text. */
export function redactText(input: string): string {
  return input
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

/** Folder segments that suggest a private location; files under them are recorded without a name. */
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

/**
 * Reduces a file path to what is useful for learning how someone works: the
 * folder shape and file type, with the user's profile folder removed. Private
 * locations and secret-looking files are recorded as "[private file]".
 */
export function sanitizeFilePath(rawPath: string): string {
  const unified = rawPath.replace(/\\/g, "/");
  const segments = unified.split("/").filter(Boolean);
  const lower = segments.map((segment) => segment.toLowerCase());
  if (lower.some((segment) => PRIVATE_PATH_SEGMENTS.has(segment))) return "[private file]";
  const fileName = segments[segments.length - 1] ?? "";
  if (SECRET_FILE_NAME.test(fileName)) return "[private file]";

  // Drop "C:" and the "Users/<name>" profile prefix so the person's account name is not stored.
  const usersIndex = lower.indexOf("users");
  const home = lower.indexOf("home");
  const profileIndex = usersIndex >= 0 ? usersIndex : home;
  const kept = profileIndex >= 0 ? segments.slice(profileIndex + 2) : segments.filter((segment) => !/^[a-z]:$/i.test(segment));
  return redactText(kept.join("/")) || "[private file]";
}

/** Window titles often contain document names, emails and tokens; keep them short and masked. */
export function sanitizeWindowTitle(title: string, maxLength = 120): string {
  const redacted = redactText(title.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim());
  return redacted.length > maxLength ? `${redacted.slice(0, maxLength - 1)}…` : redacted;
}
