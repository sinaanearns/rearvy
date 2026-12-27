/**
 * Work Twin capture policy: who may be observed, and when.
 *
 * Capture is enabled by the business with notice. It runs only while all of
 * these hold: the business turned it on, the person acknowledged the current
 * notice, they have not paused it, and the app in focus is not excluded. The
 * check is pure so the desktop app and the server apply the same rule.
 */

/** Bump when the wording of the capture notice changes; everyone must acknowledge the new one. */
export const CAPTURE_NOTICE_VERSION = 2;

/**
 * The policy as it applies right now: a business never runs on an older notice
 * than the current one, even if its stored policy predates a notice change. So
 * after a notice bump, everyone must acknowledge the new wording before any
 * capture is accepted, without anyone having to re-save a setting.
 */
export function withCurrentNotice<T extends { noticeVersion: number }>(policy: T): T;
export function withCurrentNotice<T extends { noticeVersion: number }>(policy: T | undefined): T | undefined;
export function withCurrentNotice<T extends { noticeVersion: number }>(policy: T | undefined): T | undefined {
  return policy ? { ...policy, noticeVersion: Math.max(policy.noticeVersion, CAPTURE_NOTICE_VERSION) } : undefined;
}

export interface BusinessCapturePolicy {
  enabled: boolean;
  /** Notice version the business is currently showing. */
  noticeVersion: number;
  /** Extra apps the business excludes, on top of the built-in sensitive list. */
  excludedApps: string[];
}

export interface PersonCaptureState {
  /** Notice version this person acknowledged, or null if none. */
  acknowledgedNoticeVersion: number | null;
  /** Capture is paused until this ISO time. Absent when not paused. */
  pausedUntil?: string | null;
  /** Apps this person excluded themselves (personal chat, banking, ...). */
  excludedApps?: string[];
}

export type CaptureDecision =
  | { capture: true }
  | { capture: false; reason: "business-disabled" | "notice-not-acknowledged" | "paused" | "excluded-app" };

/** Apps never captured, whatever the business or person configures. Matched on a normalized app name. */
export const ALWAYS_EXCLUDED_APPS: readonly string[] = [
  "1password",
  "bitwarden",
  "keepass",
  "lastpass",
  "dashlane",
  "authenticator",
  "windows security",
  "credential manager",
  "banking",
  "bank",
  "paypal",
  "whatsapp",
  "signal",
  "telegram",
  "messenger",
];

export function normalizeAppName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\.exe$/, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isExcludedApp(appName: string, ...extraLists: (string[] | undefined)[]): boolean {
  const app = normalizeAppName(appName);
  if (!app) return true; // an unidentifiable app is never captured
  const patterns = [...ALWAYS_EXCLUDED_APPS, ...extraLists.flatMap((list) => list ?? [])].map(normalizeAppName);
  return patterns.some((pattern) => pattern.length > 0 && (app === pattern || app.includes(pattern)));
}

export function evaluateCapture(input: {
  business: BusinessCapturePolicy;
  person: PersonCaptureState;
  appName: string;
  now: Date;
}): CaptureDecision {
  const { business, person } = input;
  if (!business.enabled) return { capture: false, reason: "business-disabled" };
  if (person.acknowledgedNoticeVersion === null || person.acknowledgedNoticeVersion < business.noticeVersion) {
    return { capture: false, reason: "notice-not-acknowledged" };
  }
  if (person.pausedUntil && Date.parse(person.pausedUntil) > input.now.getTime()) {
    return { capture: false, reason: "paused" };
  }
  if (isExcludedApp(input.appName, business.excludedApps, person.excludedApps)) {
    return { capture: false, reason: "excluded-app" };
  }
  return { capture: true };
}
