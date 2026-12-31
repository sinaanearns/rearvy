import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

type OAuthCookiePrefix =
  | "shopify_oauth"
  | "youtube_oauth"
  | "instagram_oauth"
  | "facebook_oauth"
  | "linkedin_oauth"
  | "github_oauth"
  | "ga4_oauth"
  | "gmail_oauth"
  | "gcal_oauth"
  | "gdrive_oauth"
  | "excel_oauth"
  | "slack_oauth"
  | "notion_oauth"
  | "razorpay_oauth"
  | "alpaca_oauth"
  | "stripe_oauth";

const DEV_FALLBACK_SIGNING_SECRET = randomBytes(32).toString("hex");

function getOAuthSigningSecret(): string | null {
  const candidates = [
    process.env.INTEGRATION_ENCRYPTION_KEY,
    process.env.INTERNAL_API_SECRET,
    process.env.ADMIN_SECRET,
    process.env.FIREBASE_SERVICE_ACCOUNT,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  if (process.env.NODE_ENV === "production") {
    return null;
  }
  return DEV_FALLBACK_SIGNING_SECRET;
}

function signOAuthSession(
  prefix: OAuthCookiePrefix,
  state: string,
  userId: string,
  secret: string
): string {
  return createHmac("sha256", secret)
    .update(`${prefix}:${state}:${userId}`)
    .digest("base64url");
}

function getCookieDomain(): string | undefined {
  const rawOrigin = process.env.NEXT_PUBLIC_APP_URL ?? process.env.HOST;
  if (!rawOrigin) {
    return undefined;
  }

  try {
    const hostname = new URL(rawOrigin).hostname.toLowerCase();

    if (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      /^\d+\.\d+\.\d+\.\d+$/.test(hostname)
    ) {
      return undefined;
    }

    if (!hostname.includes(".")) {
      return undefined;
    }

    return hostname.startsWith("www.") ? hostname.slice(4) : hostname;
  } catch {
    return undefined;
  }
}

function getOAuthCookieOptions() {
  // In local/dev, a forced domain (from NEXT_PUBLIC_APP_URL) can prevent
  // cookies from being stored on localhost and cause OAuth invalid_state.
  const domain = process.env.NODE_ENV === "production" ? getCookieDomain() : undefined;

  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    maxAge: 600,
    path: "/",
    ...(domain ? { domain } : {}),
  };
}

export function setOAuthSessionCookies(
  response: NextResponse,
  prefix: OAuthCookiePrefix,
  state: string,
  userId: string
) {
  const oauthCookieOptions = getOAuthCookieOptions();
  response.cookies.set(`${prefix}_state`, state, oauthCookieOptions);
  response.cookies.set(`${prefix}_uid`, userId, oauthCookieOptions);
  const secret = getOAuthSigningSecret();
  if (secret) {
    response.cookies.set(
      `${prefix}_sig`,
      signOAuthSession(prefix, state, userId, secret),
      oauthCookieOptions
    );
  }
}

export function getOAuthSessionUserId(
  request: NextRequest,
  prefix: OAuthCookiePrefix
) {
  const userId = request.cookies.get(`${prefix}_uid`)?.value ?? null;
  const state = request.cookies.get(`${prefix}_state`)?.value ?? null;
  const signature = request.cookies.get(`${prefix}_sig`)?.value ?? null;
  const secret = getOAuthSigningSecret();

  if (!userId || !state || !signature || !secret) {
    return null;
  }

  const expected = signOAuthSession(prefix, state, userId, secret);
  const providedBytes = Buffer.from(signature);
  const expectedBytes = Buffer.from(expected);
  if (
    providedBytes.length !== expectedBytes.length ||
    !timingSafeEqual(providedBytes, expectedBytes)
  ) {
    return null;
  }

  return userId;
}

export function clearOAuthSessionCookies(
  response: NextResponse,
  prefix: OAuthCookiePrefix
) {
  const oauthCookieOptions = getOAuthCookieOptions();
  response.cookies.set(`${prefix}_state`, "", {
    ...oauthCookieOptions,
    maxAge: 0,
  });
  response.cookies.set(`${prefix}_uid`, "", {
    ...oauthCookieOptions,
    maxAge: 0,
  });
  response.cookies.set(`${prefix}_sig`, "", {
    ...oauthCookieOptions,
    maxAge: 0,
  });
}
