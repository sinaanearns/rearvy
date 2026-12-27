/**
 * Reading an askUser call that wants the person to sign in somewhere.
 *
 * The card never sends a password to the model: a login is saved straight to
 * the encrypted vault (`/api/work/logins`) and the model only learns that it was
 * saved, so it can continue with `runBrowserTask` `signInWith`.
 */

export type SignInMode = "login" | "code" | "connect-google";

export type SignInProvider = "google" | "facebook" | "apple" | "github" | "microsoft";

export type SignInRequest = {
  mode: SignInMode;
  /** Bare domain such as "instagram.com". Empty for the Google connection. */
  site: string;
  /** Human name for the site, such as "Instagram". */
  siteName: string;
  alternate: { provider: SignInProvider; site: string; name: string } | null;
};

const PROVIDERS: Record<SignInProvider, { site: string; name: string }> = {
  google: { site: "accounts.google.com", name: "Google" },
  facebook: { site: "facebook.com", name: "Facebook" },
  apple: { site: "appleid.apple.com", name: "Apple" },
  github: { site: "github.com", name: "GitHub" },
  microsoft: { site: "login.microsoftonline.com", name: "Microsoft" },
};

const PURPOSE_MODES: Record<string, SignInMode> = {
  sign_in: "login",
  verification_code: "code",
  connect_google: "connect-google",
};

const DOMAIN = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** "https://www.Instagram.com/x" and "instagram.com" both become "instagram.com"; anything else is "". */
export function normalizeSignInSite(input: unknown): string {
  if (typeof input !== "string") return "";
  let value = input.trim().toLowerCase();
  if (!value) return "";
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").split(/[/?#]/)[0] ?? "";
  value = value.replace(/^www\./, "").replace(/:\d+$/, "");
  return DOMAIN.test(value) ? value : "";
}

/** "instagram.com" becomes "Instagram"; "news.ycombinator.com" becomes "Ycombinator". */
export function siteDisplayName(site: string): string {
  const parts = site.split(".");
  const name = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
  if (!name) return site;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function readSignInRequest(input: unknown): SignInRequest | null {
  const record = isRecord(input) ? input : {};
  const mode = typeof record.purpose === "string" ? PURPOSE_MODES[record.purpose] : undefined;
  if (!mode) return null;

  if (mode === "connect-google") {
    return { mode, site: "", siteName: "Google", alternate: null };
  }

  const site = normalizeSignInSite(record.site);
  // Without a usable site there is nothing to sign in to; the plain question card handles it.
  if (!site) return null;

  const alternateKey = typeof record.alternateProvider === "string" ? record.alternateProvider : "";
  const alternate =
    mode === "login" && Object.hasOwn(PROVIDERS, alternateKey)
      ? { provider: alternateKey as SignInProvider, ...PROVIDERS[alternateKey as SignInProvider] }
      : null;

  return { mode, site, siteName: siteDisplayName(site), alternate };
}

/** What the model is told after each outcome. Never contains a password. */
export function signInAnswer(
  outcome: "saved" | "alternate" | "connected",
  details: { siteName: string; username?: string; alternateName?: string; alternateSite?: string }
): { choice: string; answer: string } {
  if (outcome === "connected") {
    return { choice: "connected", answer: "Google is connected." };
  }
  if (outcome === "alternate") {
    return {
      choice: `use_${(details.alternateName ?? "other").toLowerCase()}`,
      answer: `Saved a ${details.alternateName} login (signInWith "${details.alternateSite}") to use for ${details.siteName}. Sign in to ${details.siteName} with ${details.alternateName}.`,
    };
  }
  return {
    choice: "saved",
    answer: `Saved the ${details.siteName} login${details.username ? ` for ${details.username}` : ""}. Use runBrowserTask with signInWith.`,
  };
}
