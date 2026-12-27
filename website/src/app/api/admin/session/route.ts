import { NextRequest, NextResponse } from "next/server";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_MAX_AGE_SECONDS,
  createAdminSessionToken,
  isAdminSecretConfigured,
  isAdminSecretValid,
} from "@/lib/security/admin-auth";
import {
  clearAdminLoginFailures,
  reserveAdminLoginAttempt,
  type AdminLoginLockStatus,
} from "@/lib/security/admin-login-throttle";

function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict" as const,
    path: "/api",
    maxAge: ADMIN_SESSION_MAX_AGE_SECONDS,
    priority: "high" as const,
  };
}

function lockoutResponse(lock: Extract<AdminLoginLockStatus, { status: "locked" }>) {
  const duration = lock.level === "ten-hours" ? "10 hours" : "1 hour";
  return NextResponse.json(
    {
      error: `Too many failed attempts. Please try again in ${duration}.`,
      retryAfterSeconds: lock.retryAfterSeconds,
    },
    {
      status: 429,
      headers: { "Retry-After": String(lock.retryAfterSeconds) },
    }
  );
}

function unavailableResponse() {
  return NextResponse.json(
    { error: "Admin sign-in is temporarily unavailable. Please try again shortly." },
    { status: 503 }
  );
}

function readSecret(value: unknown): string {
  return typeof value === "string" && value.length <= 1_024 ? value.trim() : "";
}

/** Creates a short-lived, HTTP-only administrator session after a valid key. */
export async function POST(request: NextRequest) {
  if (!isAdminSecretConfigured()) {
    return unavailableResponse();
  }

  // The attempt is counted before the password is compared, so a burst of
  // concurrent requests cannot each be checked against the same allowance.
  const attempt = await reserveAdminLoginAttempt(request);
  if (attempt.status === "locked") return lockoutResponse(attempt);
  if (attempt.status === "unavailable") return unavailableResponse();

  try {
    const body = await readJsonRecord(request);
    const secret = readSecret(body.secret);

    if (!isAdminSecretValid(secret)) {
      return NextResponse.json({ error: "Invalid admin password." }, { status: 401 });
    }

    await clearAdminLoginFailures(request);
    const sessionToken = createAdminSessionToken();
    if (!sessionToken) return unavailableResponse();

    const response = NextResponse.json({ authenticated: true });
    response.cookies.set({
      name: ADMIN_SESSION_COOKIE,
      value: sessionToken,
      ...cookieOptions(),
    });
    return response;
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ error: "Unable to authenticate administrator." }, { status: 500 });
  }
}

/** Removes the browser session without exposing or retaining the admin secret. */
export function DELETE() {
  const response = NextResponse.json({ authenticated: false });
  response.cookies.set({
    name: ADMIN_SESSION_COOKIE,
    value: "",
    ...cookieOptions(),
    maxAge: 0,
  });
  return response;
}
