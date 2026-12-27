/**
 * Catching details a model made up.
 *
 * The failure that does the most damage in an agent is not a wrong opinion, it
 * is a confident, specific detail that was never in anything it read: a phone
 * number for a restaurant, an email address for a person, a link to a page that
 * does not exist. Those are exactly the details a person acts on without
 * double-checking.
 *
 * This is a deliberate, narrow check, not a general fact-checker. It looks only
 * at identifiers that cannot be worked out by reasoning (phone numbers, email
 * addresses and links) and asks one question of each: does it appear anywhere in
 * what the model was actually given, meaning the owner's messages, the tool
 * results and the files it read? If not, nobody could have told it that, so it
 * is flagged. It uses no model, so it cannot be argued with, and it never edits
 * the answer: it only says what it could not verify.
 */

export type ClaimKind = "phone" | "email" | "link";

export type Claim = {
  kind: ClaimKind;
  /** Exactly as written in the answer. */
  text: string;
  /** What two spellings of the same detail share. */
  key: string;
};

const MAX_TEXT = 200_000;
const MAX_CLAIMS = 300;

// Applied to one short token at a time and anchored, so a long run of look-alike characters
// cannot make the engine rescan it from every starting point.
const EMAIL_TOKEN = /^[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}$/i;
const DOMAIN_TOKEN = /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i;
const TOKEN_SPLIT = /[\s<>"'`()[\]{},;|:=]+/;
const MAX_TOKEN = 320;
const LINK = /https?:\/\/[^\s<>"'`)\]}]+/gi;
// A leading + with an international number, or a 3-3-4 North American number. A bare run of
// digits is never a phone number here: order numbers and timestamps would drown the signal.
const PHONE = /(?<![\w@./+-])(?:\+\d[\d ().-]{6,17}\d|\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4})(?![\w@-])/g;

function trimLink(value: string) {
  return value.replace(/[.,;:!?]+$/, "");
}

function linkKey(raw: string) {
  try {
    const url = new URL(trimLink(raw));
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const path = url.pathname.replace(/\/+$/, "").toLowerCase();
    return `${host}${path}`;
  } catch {
    return null;
  }
}

function phoneKey(raw: string) {
  const digits = raw.replace(/\D/g, "");
  if (raw.trim().startsWith("+")) return digits.length >= 8 && digits.length <= 15 ? digits.slice(-10) : null;
  return digits.length === 10 || (digits.length === 11 && digits.startsWith("1")) ? digits.slice(-10) : null;
}

/** Every checkable detail in `text`, once each. Bounded, so hostile input stays cheap. */
export function extractClaims(text: string): Claim[] {
  const source = text.slice(0, MAX_TEXT);
  const claims = new Map<string, Claim>();
  const add = (kind: ClaimKind, raw: string, key: string | null) => {
    if (!key || claims.size >= MAX_CLAIMS) return;
    const id = `${kind}:${key}`;
    if (!claims.has(id)) claims.set(id, { kind, text: raw, key });
  };
  for (const match of source.match(LINK) ?? []) add("link", trimLink(match), linkKey(match));
  // Emails inside links (a mailto or a login URL) are covered by the link; the rest are checked alone.
  const withoutLinks = source.replace(LINK, " ");
  for (const token of withoutLinks.split(TOKEN_SPLIT)) {
    if (token.length > MAX_TOKEN) continue;
    const candidate = token.replace(/^mailto/i, "").replace(/[.,!?]+$/, "");
    if (candidate.includes("@") && EMAIL_TOKEN.test(candidate)) add("email", candidate, candidate.toLowerCase());
  }
  for (const match of withoutLinks.match(PHONE) ?? []) add("phone", match.trim(), phoneKey(match));
  return [...claims.values()];
}

type EvidenceIndex = { phones: Set<string>; emails: Set<string>; links: Set<string>; hosts: Set<string> };

function indexEvidence(evidence: readonly string[]): EvidenceIndex {
  const index: EvidenceIndex = { phones: new Set(), emails: new Set(), links: new Set(), hosts: new Set() };
  for (const piece of evidence) {
    for (const claim of extractClaims(piece)) {
      if (claim.kind === "phone") index.phones.add(claim.key);
      else if (claim.kind === "email") index.emails.add(claim.key);
      else {
        index.links.add(claim.key);
        index.hosts.add(claim.key.split("/")[0]);
      }
    }
    // Bare domains ("see acme.com") still count as seen.
    for (const token of piece.slice(0, MAX_TEXT).split(TOKEN_SPLIT)) {
      if (token.length > MAX_TOKEN) continue;
      const host = token.split("/")[0].replace(/[.,!?]+$/, "");
      if (DOMAIN_TOKEN.test(host)) index.hosts.add(host.toLowerCase().replace(/^www\./, ""));
    }
  }
  return index;
}

/**
 * The details in `answer` that appear nowhere in `evidence`.
 *
 * A link is grounded when the exact page was seen, or when it is just a site's
 * front page and the site itself was seen. A deep link on a real site that the
 * model never saw is the classic invention, so that is flagged.
 */
export function findUngroundedClaims(answer: string, evidence: readonly string[]): Claim[] {
  const index = indexEvidence(evidence);
  return extractClaims(answer).filter((claim) => {
    if (claim.kind === "phone") return !index.phones.has(claim.key);
    if (claim.kind === "email") return !index.emails.has(claim.key);
    if (index.links.has(claim.key)) return false;
    const [host, ...rest] = claim.key.split("/");
    return !(rest.length === 0 && index.hosts.has(host));
  });
}

const MAX_LISTED = 5;

/** The answer with a plain note appended if anything in it could not be verified. */
export function annotateUngrounded(answer: string, evidence: readonly string[]) {
  const ungrounded = findUngroundedClaims(answer, evidence);
  if (ungrounded.length === 0) return { text: answer, ungrounded };
  const listed = ungrounded
    .slice(0, MAX_LISTED)
    .map((claim) => `${claim.kind === "link" ? "link" : claim.kind === "email" ? "email" : "phone"} ${claim.text}`)
    .join("; ");
  const more = ungrounded.length > MAX_LISTED ? ` and ${ungrounded.length - MAX_LISTED} more` : "";
  return {
    text: `${answer}\n\nNot verified: I could not find ${listed}${more} in anything I read or that you told me, so check it before you rely on it.`,
    ungrounded,
  };
}
