import { createHmac, timingSafeEqual } from "node:crypto";

type AdminRequestLike = {
  headers: Pick<Headers, "get">;
};

const MIN_PRODUCTION_ADMIN_SECRET_LENGTH = 32;
const SESSION_VERSION = "v1";

export const ADMIN_SESSION_COOKIE = "rearvy_admin_session";
export const ADMIN_SESSION_MAX_AGE_SECONDS = 8 * 60 * 60;

function configuredAdminSecret(): string | null {
  const secret = process.env.ADMIN_SECRET?.trim();
  if (!secret) return null;

  // Local development uses the operator's existing local key. Production must
  // use a high-entropy secret and never falls back to a published default.
  if (
    process.env.NODE_ENV === "production" &&
    secret.length < MIN_PRODUCTION_ADMIN_SECRET_LENGTH
  ) {
    return null;
  }

  return secret;
}

function secretsMatch(provided: string, expected: string): boolean {
  const providedBytes = Buffer.from(provided);
  const expectedBytes = Buffer.from(expected);

  return (
    providedBytes.length === expectedBytes.length &&
    timingSafeEqual(providedBytes, expectedBytes)
  );
}

function readCookie(request: AdminRequestLike, name: string): string | null {
  const cookieHeader = request.headers.get("cookie") ?? "";

  for (const part of cookieHeader.split(";")) {
    const separatorIndex = part.indexOf("=");
    if (separatorIndex < 1) continue;

    if (part.slice(0, separatorIndex).trim() !== name) continue;

    try {
      return decodeURIComponent(part.slice(separatorIndex + 1).trim());
    } catch {
      return null;
    }
  }

  return null;
}

function sessionSignature(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

function sessionTokenIsValid(token: string, secret: string, now: number): boolean {
  const parts = token.split(".");
  if (parts.length !== 3) return false;

  const [version, expiry, providedSignature] = parts;
  if (version !== SESSION_VERSION || !/^[0-9]+$/.test(expiry) || !providedSignature) {
    return false;
  }

  const expiresAt = Number(expiry);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return false;

  const payload = `${version}.${expiry}`;
  return secretsMatch(providedSignature, sessionSignature(payload, secret));
}

export function isAdminSecretConfigured(): boolean {
  return configuredAdminSecret() !== null;
}

/** Compares an operator-provided key without exposing the configured secret. */
export function isAdminSecretValid(provided: string): boolean {
  const expectedSecret = configuredAdminSecret();
  return Boolean(expectedSecret && provided.length > 0 && secretsMatch(provided, expectedSecret));
}

/** Issues a signed token that the route handler stores only in an HTTP-only cookie. */
export function createAdminSessionToken(now = Date.now()): string | null {
  const secret = configuredAdminSecret();
  if (!secret) return null;

  const expiresAt = now + ADMIN_SESSION_MAX_AGE_SECONDS * 1_000;
  const payload = `${SESSION_VERSION}.${expiresAt}`;
  return `${payload}.${sessionSignature(payload, secret)}`;
}

/**
 * Authenticate the small operator-only admin surface.
 *
 * Browser requests authenticate with a signed, HTTP-only cookie. The raw
 * password is accepted only by the login endpoint, so it is not retained in
 * sessionStorage or attached to each admin API request.
 */
export function isAdminRequestAuthorized(
  request: AdminRequestLike,
  now = Date.now()
): boolean {
  const secret = configuredAdminSecret();
  const sessionToken = readCookie(request, ADMIN_SESSION_COOKIE);

  return Boolean(sessionToken && secret && sessionTokenIsValid(sessionToken, secret, now));
}
