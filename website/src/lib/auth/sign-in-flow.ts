/** Firebase can include the server's sentence after the error code. */
export function isExpiredFirebaseKey(code: string): boolean {
  return code === "auth/api-key-expired" || code.startsWith("auth/api-key-expired.");
}

/** Only local app destinations may be used after an authentication attempt. */
export function resolveAuthRedirect(value: string | null | undefined, fallback = "/chat/new") {
  const candidate = value?.trim();
  if (!candidate || !candidate.startsWith("/") || candidate.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(candidate)) {
    return fallback;
  }

  const pathname = candidate.split(/[?#]/, 1)[0];
  if (/%(?:2f|5c)/i.test(pathname)) return fallback;
  if (candidate.toLowerCase() === "/chatdashbord" || candidate.toLowerCase() === "/chatdashboard") {
    return "/chat";
  }
  return candidate;
}

export function authSwitchHref(route: "/login" | "/signup", redirect: string, claimShop: string | null) {
  const params = new URLSearchParams({ redirect: resolveAuthRedirect(redirect) });
  if (claimShop) params.set("claim_shop", claimShop);
  return `${route}?${params.toString()}`;
}

export function getGoogleSignInError(error: unknown): string | null {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code)
      : "";
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";

  if (code === "auth/unauthorized-domain") {
    const origin = typeof window !== "undefined" ? window.location.origin : "this site";
    return `Google sign-in is blocked because ${origin} is not an authorized Firebase domain. Add it in Firebase Authentication > Settings > Authorized domains.`;
  }

  if (code === "auth/popup-blocked" || code === "auth/popup-closed-by-user") {
    return "The Google sign-in window was blocked or closed. Allow popups and try again.";
  }

  if (code === "auth/internal-error" || message.includes("[28444]")) {
    return "Google sign-in is not configured correctly in the Google/Firebase console. Enable the Google provider and configure its authorized JavaScript origins and redirect URIs.";
  }

  return null;
}

export function getAppleSignInError(error: unknown): string | null {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code)
      : "";

  if (code === "auth/unauthorized-domain") {
    const origin = typeof window !== "undefined" ? window.location.origin : "this site";
    return `Apple sign-in is blocked because ${origin} is not an authorized Firebase domain. Add it in Firebase Authentication > Settings > Authorized domains.`;
  }

  if (code === "auth/operation-not-allowed") {
    return "Apple sign-in is not enabled in Firebase Authentication.";
  }

  if (code === "auth/popup-blocked" || code === "auth/popup-closed-by-user") {
    return "The Apple sign-in window was blocked or closed. Allow popups and try again.";
  }

  if (code === "auth/account-exists-with-different-credential") {
    return "An account already exists for this email. Sign in with its existing method first.";
  }

  return null;
}
