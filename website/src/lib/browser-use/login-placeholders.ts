import { hostBelongsToSite } from "@/lib/work/logins/login-vault";
import { generateTotp, recentTotpCodes, secondsUntilNextCode, type TotpConfig } from "@/lib/work/logins/login-totp";

/**
 * How a browser step signs in without the model ever seeing the password.
 *
 * The step generator is told that two placeholders exist and writes code that
 * uses them. Just before a step runs, the placeholders are swapped for the real
 * values, and only if the page the browser is on belongs to the login's own
 * site; on any other page the step is refused, so a hostile page or a confused
 * model cannot send the password somewhere else. Everything the step prints or
 * logs afterwards is scrubbed of the values before it is stored or shown.
 */

export const LOGIN_USERNAME_PLACEHOLDER = "{{REARVY_LOGIN_USERNAME}}";
export const LOGIN_PASSWORD_PLACEHOLDER = "{{REARVY_LOGIN_PASSWORD}}";
export const LOGIN_TOTP_PLACEHOLDER = "{{REARVY_LOGIN_TOTP}}";

export type BrowserLogin = { site: string; username: string; password: string; totp?: TotpConfig };

const GUIDANCE_BASE = `A saved login for this site is available. To sign in, type the exact text ${LOGIN_USERNAME_PLACEHOLDER} into the username or email field and ${LOGIN_PASSWORD_PLACEHOLDER} into the password field, for example page.fill('input[type=password]', '${LOGIN_PASSWORD_PLACEHOLDER}'). Never write a real username or password, never print or return those placeholders, and never use them on any other website.`;

const GUIDANCE_NO_TOTP = ` If the site shows a CAPTCHA, a one-time code or a 'verify it's you' step you cannot pass, stop and report that instead of guessing.`;

const GUIDANCE_TOTP = ` This login also has an authenticator app code saved. When the site asks for the 6-digit code from an authenticator app, type the exact text ${LOGIN_TOTP_PLACEHOLDER} into that field, for example page.fill('input[autocomplete=one-time-code]', '${LOGIN_TOTP_PLACEHOLDER}'), and submit straight away because the code changes every 30 seconds. It is not an SMS or email code. If the site shows a CAPTCHA, an SMS or email code, or a 'verify it's you' step you cannot pass, stop and report that instead of guessing.`;

/** What the step generator is told about the saved login: only placeholders, never values. */
export function loginPlaceholderGuidance(login: BrowserLogin | null | undefined) {
  if (!login) return null;
  return GUIDANCE_BASE + (login.totp ? GUIDANCE_TOTP : GUIDANCE_NO_TOTP);
}

export const LOGIN_PLACEHOLDER_GUIDANCE = GUIDANCE_BASE + GUIDANCE_NO_TOTP;

export function usesLoginPlaceholder(code: string) {
  return (
    code.includes(LOGIN_USERNAME_PLACEHOLDER) ||
    code.includes(LOGIN_PASSWORD_PLACEHOLDER) ||
    code.includes(LOGIN_TOTP_PLACEHOLDER)
  );
}

function hostOf(url: string | null | undefined) {
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

export type PlaceholderResult =
  | { ok: true; code: string }
  | { ok: false; reason: string };

/** Replaces the placeholders with the login's values, only on the login's own site. */
export function injectLoginSecrets(
  code: string,
  login: BrowserLogin | null,
  currentUrl: string | null | undefined,
  nowMs: number = Date.now()
): PlaceholderResult {
  if (!usesLoginPlaceholder(code)) return { ok: true, code };
  if (!login) {
    return { ok: false, reason: "No saved login is available for this task, so the sign-in placeholders cannot be filled." };
  }
  const host = hostOf(currentUrl);
  if (!host || !hostBelongsToSite(host, login.site)) {
    return {
      ok: false,
      reason: `The saved login for ${login.site} can only be typed into a ${login.site} page. Open the sign-in page on ${login.site} first.`,
    };
  }
  if (code.includes(LOGIN_TOTP_PLACEHOLDER) && !login.totp) {
    return { ok: false, reason: `There is no authenticator code saved for ${login.site}, so the code placeholder cannot be filled.` };
  }
  // A code with moments left would expire before the page submits it; use the next one.
  const totpCode = login.totp
    ? generateTotp(login.totp, nowMs, secondsUntilNextCode(login.totp, nowMs) <= 2 ? 1 : 0)
    : "";
  // Plain string replacement with a function so a "$" in a password is literal.
  const literal = (value: string) => value.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/"/g, '\\"').replace(/\r/g, "\\r").replace(/\n/g, "\\n");
  return {
    ok: true,
    code: code
      .split(LOGIN_USERNAME_PLACEHOLDER).join(literal(login.username))
      .split(LOGIN_PASSWORD_PLACEHOLDER).join(literal(login.password))
      .split(LOGIN_TOTP_PLACEHOLDER).join(totpCode),
  };
}

/** Removes the login's values from text that is about to be stored or shown. */
export function maskLoginSecrets(text: string, login: BrowserLogin | null, nowMs: number = Date.now()) {
  if (!login || !text) return text;
  let masked = text;
  for (const [value, label] of [
    [login.password, "[saved password]"],
    [login.username, "[saved username]"],
  ] as const) {
    if (value.length >= 3) masked = masked.split(value).join(label);
  }
  if (login.totp) {
    // Also covers the neighbouring windows: a step that ran a few seconds ago used one of them.
    for (const code of new Set(recentTotpCodes(login.totp, nowMs))) {
      masked = masked.split(code).join("[authenticator code]");
    }
  }
  return masked;
}
