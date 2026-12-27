/**
 * Business and employee identifiers for invite-only business accounts.
 *
 * An employee signs in with one string, `<business>-<employee>`. A business ID
 * may contain hyphens but an employee name may not, so the last hyphen always
 * separates the two and the login string is never ambiguous.
 */

export class BusinessIdentityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BusinessIdentityError";
  }
}

const BUSINESS_ID_PATTERN = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){1,30}[a-z0-9]$/;
const EMPLOYEE_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9._]{0,30}[a-z0-9])?$/;

/** IDs a business must never take: they would pass for Rearvy itself or for a system route. */
const RESERVED_BUSINESS_IDS = new Set([
  "admin",
  "administrator",
  "api",
  "app",
  "auth",
  "billing",
  "business",
  "help",
  "login",
  "maria",
  "members",
  "owner",
  "root",
  "rearvy",
  "security",
  "signin",
  "signup",
  "staff",
  "status",
  "support",
  "system",
  "team",
  "www",
]);

/** One fixed domain, so the browser sign-in form and the server derive the same hidden email. */
export const MEMBER_EMAIL_DOMAIN = "members.rearvy.com";

export function normalizeBusinessId(input: unknown): string {
  const value = typeof input === "string" ? input.trim().toLowerCase() : "";
  if (!BUSINESS_ID_PATTERN.test(value) || value.includes("--")) {
    throw new BusinessIdentityError(
      "Business ID must be 3 to 32 characters: lowercase letters, numbers and single hyphens, starting and ending with a letter or number."
    );
  }
  if (RESERVED_BUSINESS_IDS.has(value) || value.startsWith("rearvy-")) {
    throw new BusinessIdentityError("That Business ID is reserved. Choose a different one.");
  }
  return value;
}

export function normalizeEmployeeName(input: unknown): string {
  const value = typeof input === "string" ? input.trim().toLowerCase() : "";
  if (!EMPLOYEE_NAME_PATTERN.test(value) || value.length < 2 || /[._]{2}/.test(value)) {
    throw new BusinessIdentityError(
      "Employee name must be 2 to 32 characters: lowercase letters, numbers, dots and underscores, with no hyphens or spaces."
    );
  }
  return value;
}

/**
 * The name an owner signs in with, as `<business>-owner`. Employees can never
 * choose it, so an owner's sign-in string cannot match an employee's.
 */
export const OWNER_EMPLOYEE_NAME = "owner";

/** Joins a business and employee into the string the employee types at sign-in. */
export function formatLoginName(businessId: string, employeeName: string): string {
  return `${normalizeBusinessId(businessId)}-${normalizeEmployeeName(employeeName)}`;
}

/**
 * Splits a sign-in string on its last hyphen. Returns null for anything that is
 * not a valid pair, so callers can answer with one generic error and never
 * reveal whether the business or the employee part was wrong.
 */
export function parseLoginName(input: unknown): { businessId: string; employeeName: string } | null {
  const value = typeof input === "string" ? input.trim().toLowerCase() : "";
  if (value.length < 6 || value.length > 65) return null;
  const split = value.lastIndexOf("-");
  if (split < 1) return null;
  try {
    return {
      businessId: normalizeBusinessId(value.slice(0, split)),
      employeeName: normalizeEmployeeName(value.slice(split + 1)),
    };
  } catch {
    return null;
  }
}

/** Stable Firestore document ID for one person inside one business. */
export function memberDocumentId(businessId: string, employeeName: string): string {
  return `${normalizeBusinessId(businessId)}__${normalizeEmployeeName(employeeName)}`;
}

/**
 * The hidden email Firebase Auth stores for a member. Members never see or use
 * it: they sign in with their login string and password-reset mail is not sent
 * to it, so a reset is an owner re-invite.
 */
export function memberAuthEmail(
  businessId: string,
  employeeName: string,
  domain: string = MEMBER_EMAIL_DOMAIN
): string {
  return `${normalizeEmployeeName(employeeName)}@${normalizeBusinessId(businessId)}.${domain}`;
}
