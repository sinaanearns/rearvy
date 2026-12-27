import { createHash, randomBytes } from "node:crypto";

/** An invite is valid for 72 hours and works exactly once. */
export const INVITE_TTL_MS = 72 * 60 * 60 * 1_000;

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** A new unguessable one-time token: 256 bits, URL-safe. Shown once, never stored. */
export function generateInviteToken(): string {
  return randomBytes(32).toString("base64url");
}

export function isWellFormedInviteToken(token: unknown): token is string {
  return typeof token === "string" && TOKEN_PATTERN.test(token);
}

/**
 * Only this hash is stored. It doubles as the invite's document ID, so
 * redeeming a token is a single document read rather than a query.
 */
export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function inviteExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + INVITE_TTL_MS);
}
