import { evaluateCapture, normalizeAppName, type BusinessCapturePolicy, type PersonCaptureState } from "./policy";
import { sanitizeFilePath, sanitizeWindowTitle } from "./redact";
import { MAX_RAW_AGE_HOURS } from "./retention";

/**
 * Server-side intake of captured events. The desktop already masked and
 * filtered them, but the server never trusts the device: it re-applies the
 * consent rules, re-masks titles, and bounds every field before anything is
 * stored.
 */

export const MAX_EVENTS_PER_UPLOAD = 200;
const MAX_DURATION_MS = 4 * 3_600_000;
const MIN_DURATION_MS = 2_000;
const MAX_FUTURE_SKEW_MS = 5 * 60_000;
const ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

interface StoredEventBase {
  /** The device's event ID. Also the document ID, so re-uploading is harmless. */
  id: string;
  businessId: string;
  memberId: string;
  capturedAt: string;
  receivedAt: string;
}

/** Which app was in front, and for how long. */
export interface StoredAppFocusEvent extends StoredEventBase {
  kind: "app_focus";
  app: string;
  title: string;
  durationMs: number;
}

/**
 * A file the person worked on, in a folder they chose to share. Only a masked
 * path relative to their profile is kept: never contents, never the account name.
 */
export interface StoredFileActivityEvent extends StoredEventBase {
  kind: "file_activity";
  path: string;
}

export type StoredCaptureEvent = StoredAppFocusEvent | StoredFileActivityEvent;

const MAX_PATH_LENGTH = 300;

export type IngestResult =
  | { ok: false; reason: "business-disabled" | "notice-not-acknowledged" | "too-many-events" | "invalid-body" }
  | { ok: true; accepted: StoredCaptureEvent[]; rejected: number };

export function ingestEvents(input: {
  body: unknown;
  businessId: string;
  memberId: string;
  business: BusinessCapturePolicy | undefined;
  person: PersonCaptureState | undefined;
  now: Date;
}): IngestResult {
  const { now } = input;
  if (!Array.isArray(input.body)) return { ok: false, reason: "invalid-body" };
  if (input.body.length > MAX_EVENTS_PER_UPLOAD) return { ok: false, reason: "too-many-events" };

  // Consent is checked with the pause cleared: events recorded before a pause are
  // legitimate, while "enabled" and "acknowledged" must hold for anything at all.
  const person: PersonCaptureState = { ...(input.person ?? { acknowledgedNoticeVersion: null }), pausedUntil: null };
  const business: BusinessCapturePolicy = input.business ?? { enabled: false, noticeVersion: 1, excludedApps: [] };
  const baseline = evaluateCapture({ business, person, appName: "consent-check", now });
  if (!baseline.capture && baseline.reason !== "excluded-app") {
    return { ok: false, reason: baseline.reason === "business-disabled" ? "business-disabled" : "notice-not-acknowledged" };
  }

  const oldest = now.getTime() - MAX_RAW_AGE_HOURS * 3_600_000;
  const newest = now.getTime() + MAX_FUTURE_SKEW_MS;
  const accepted: StoredCaptureEvent[] = [];
  const seen = new Set<string>();
  let rejected = 0;

  for (const raw of input.body) {
    const event = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : null;
    const capturedAt = typeof event?.capturedAt === "string" ? Date.parse(event.capturedAt) : Number.NaN;
    const durationMs = event?.durationMs;
    if (event !== null && event.kind === "file_activity") {
      const fileOk =
        typeof event.id === "string" &&
        ID_PATTERN.test(event.id) &&
        !seen.has(event.id) &&
        typeof event.path === "string" &&
        event.path.length > 0 &&
        event.path.length <= MAX_PATH_LENGTH * 2 &&
        Number.isFinite(capturedAt) &&
        capturedAt >= oldest &&
        capturedAt <= newest;
      // The path is sanitized again here; a path that turns out to be private is dropped.
      const path = fileOk ? sanitizeFilePath(String(event.path)).slice(0, MAX_PATH_LENGTH) : "";
      if (!fileOk || path === "" || path === "[private file]") {
        rejected += 1;
        continue;
      }
      seen.add(String(event.id));
      accepted.push({
        id: String(event.id),
        businessId: input.businessId,
        memberId: input.memberId,
        kind: "file_activity",
        path,
        capturedAt: new Date(capturedAt).toISOString(),
        receivedAt: now.toISOString(),
      });
      continue;
    }

    const valid =
      event !== null &&
      typeof event.id === "string" &&
      ID_PATTERN.test(event.id) &&
      !seen.has(event.id) &&
      event.kind === "app_focus" &&
      typeof event.app === "string" &&
      typeof durationMs === "number" &&
      Number.isInteger(durationMs) &&
      durationMs >= MIN_DURATION_MS &&
      durationMs <= MAX_DURATION_MS &&
      Number.isFinite(capturedAt) &&
      capturedAt >= oldest &&
      capturedAt <= newest;
    if (!valid || event === null) {
      rejected += 1;
      continue;
    }

    const app = normalizeAppName(String(event.app)).slice(0, 80);
    const decision = evaluateCapture({ business, person, appName: app, now });
    if (!decision.capture) {
      rejected += 1;
      continue;
    }

    seen.add(String(event.id));
    accepted.push({
      id: String(event.id),
      businessId: input.businessId,
      memberId: input.memberId,
      kind: "app_focus",
      app,
      title: typeof event.title === "string" ? sanitizeWindowTitle(event.title) : "",
      capturedAt: new Date(capturedAt).toISOString(),
      durationMs: durationMs as number,
      receivedAt: now.toISOString(),
    });
  }

  return { ok: true, accepted, rejected };
}
