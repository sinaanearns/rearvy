import { randomUUID } from "node:crypto";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { resolveAccountDoc } from "@/lib/integrations/accounts";
import { decrypt } from "@/lib/utils/encryption";
import { ensureValidToken } from "../gmail/client"; // Reuses existing token validation
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("GoogleCalendar:Client");

export interface GoogleCalendarEventInput {
  id?: string;
  summary: string;
  description?: string;
  startTime: string; // ISO String
  endTime: string; // ISO String
  timeZone?: string;
  location?: string;
  attendees?: Array<{ email: string; displayName?: string }>;
  /** Ask Google Calendar to attach a new Google Meet link to the event. */
  addMeetLink?: boolean;
  guestsCanInviteOthers?: boolean;
  guestsCanModify?: boolean;
  guestsCanSeeOtherGuests?: boolean;
  privateExtendedProperties?: Record<string, string>;
}

/**
 * Loads valid OAuth token for Google APIs.
 * Checks for google_calendar integration first, falls back to gmail.
 */
export async function getValidGoogleToken(
  userId: string,
  options: {
    allowGmailFallback?: boolean;
    activeCalendarOnly?: boolean;
    /** Names one of several Google accounts; the default account otherwise. */
    accountHint?: string | null;
  } = {}
): Promise<string | null> {
  const db = adminDb;
  const allowGmailFallback = options.allowGmailFallback ?? true;
  
  // 1. The named (or default) Google Calendar account first.
  const choice = { accountHint: options.accountHint ?? null };
  let doc = await resolveAccountDoc(db, userId, "google_calendar", { ...choice, activeOnly: options.activeCalendarOnly });

  // 2. Fall back to the matching (or default) Gmail account.
  if (!doc && allowGmailFallback) {
    doc = await resolveAccountDoc(db, userId, "gmail", choice);
  }

  if (!doc) {
    log.warn(`No Google integrations found for user ${userId}`);
    return null;
  }

  const integration = doc.data();
  const refreshIv = integration.sync_cursor?.refresh_iv;

  if (
    !integration.access_token_enc ||
    !integration.token_iv ||
    !integration.refresh_token_enc ||
    !refreshIv
  ) {
    log.warn(`Google auth credentials incomplete for integration ${doc.id}`);
    return null;
  }

  try {
    const accessToken = decrypt(integration.access_token_enc, integration.token_iv);
    const refreshToken = decrypt(integration.refresh_token_enc, refreshIv);
    const tokenExpiresAt = new Date(integration.token_expires_at || Date.now());

    const validAccessToken = await ensureValidToken(db, doc.id, {
      accessToken,
      refreshToken,
      tokenExpiresAt,
    });

    return validAccessToken;
  } catch (error) {
    log.error("Failed to ensure valid Google token", error);
    return null;
  }
}

/** Lists events from Google Calendar. */
export async function listCalendarEvents(params: {
  userId: string;
  timeMin?: string;
  timeMax?: string;
  maxResults?: number;
  requireCalendarIntegration?: boolean;
  activeCalendarOnly?: boolean;
  accountHint?: string | null;
  signal?: AbortSignal;
}) {
  const {
    userId,
    timeMin,
    timeMax,
    maxResults = 10,
    requireCalendarIntegration = false,
  } = params;
  const token = await getValidGoogleToken(userId, {
    allowGmailFallback: !requireCalendarIntegration,
    activeCalendarOnly: params.activeCalendarOnly,
    accountHint: params.accountHint,
  });
  if (!token) {
    throw new Error("Google Calendar is not connected or authenticated.");
  }

  const query = new URLSearchParams({
    maxResults: String(maxResults),
    singleEvents: "true",
    orderBy: "startTime",
    ...(timeMin ? { timeMin } : {}),
    ...(timeMax ? { timeMax } : {}),
  });

  const response = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?${query.toString()}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal: params.signal,
    }
  );

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Google Calendar list failed: ${response.status} ${text}`);
  }

  return response.json();
}

export function buildGoogleCalendarEventBody(event: GoogleCalendarEventInput) {
  if (event.id && !/^[0-9a-v]{5,1024}$/.test(event.id)) {
    throw new Error("Google Calendar event ID has an invalid format.");
  }

  return {
    ...(event.id ? { id: event.id } : {}),
    summary: event.summary,
    description: event.description,
    location: event.location,
    start: {
      dateTime: event.startTime,
      ...(event.timeZone ? { timeZone: event.timeZone } : {}),
    },
    end: {
      dateTime: event.endTime,
      ...(event.timeZone ? { timeZone: event.timeZone } : {}),
    },
    ...(event.attendees && event.attendees.length > 0
      ? {
          attendees: event.attendees.map((attendee) => ({
            email: attendee.email,
            ...(attendee.displayName ? { displayName: attendee.displayName } : {}),
          })),
        }
      : {}),
    ...(event.addMeetLink
      ? {
          conferenceData: {
            createRequest: {
              requestId: randomUUID(),
              conferenceSolutionKey: { type: "hangoutsMeet" },
            },
          },
        }
      : {}),
    ...(typeof event.guestsCanInviteOthers === "boolean"
      ? { guestsCanInviteOthers: event.guestsCanInviteOthers }
      : {}),
    ...(typeof event.guestsCanModify === "boolean"
      ? { guestsCanModify: event.guestsCanModify }
      : {}),
    ...(typeof event.guestsCanSeeOtherGuests === "boolean"
      ? { guestsCanSeeOtherGuests: event.guestsCanSeeOtherGuests }
      : {}),
    ...(event.privateExtendedProperties
      ? { extendedProperties: { private: event.privateExtendedProperties } }
      : {}),
  };
}

async function getCalendarEventById(token: string, eventId: string) {
  const response = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!response.ok) return null;
  return response.json();
}

/** Creates an event in Google Calendar. */
export async function createCalendarEvent(params: {
  userId: string;
  event: GoogleCalendarEventInput;
  sendUpdates?: "all" | "externalOnly" | "none";
  requireCalendarIntegration?: boolean;
  accountHint?: string | null;
}) {
  const {
    userId,
    event,
    sendUpdates = "none",
    requireCalendarIntegration = false,
  } = params;
  const token = await getValidGoogleToken(userId, {
    allowGmailFallback: !requireCalendarIntegration,
    accountHint: params.accountHint,
  });
  if (!token) {
    throw new Error("Google Calendar is not connected or authenticated.");
  }

  const body = buildGoogleCalendarEventBody(event);
  const query = new URLSearchParams({ sendUpdates });
  // Google only honours conferenceData when the request opts in to version 1.
  if (event.addMeetLink) query.set("conferenceDataVersion", "1");

  const response = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?${query.toString()}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    }
  );

  if (!response.ok) {
    if (response.status === 409 && event.id) {
      const existing = await getCalendarEventById(token, event.id);
      if (existing) return existing;
    }
    const text = await response.text();
    throw new Error(`Google Calendar create failed: ${response.status} ${text}`);
  }

  return response.json();
}

/** Updates an existing event in Google Calendar. */
export async function updateCalendarEvent(params: {
  userId: string;
  eventId: string;
  event: Partial<GoogleCalendarEventInput>;
  accountHint?: string | null;
}) {
  const { userId, eventId, event } = params;
  const token = await getValidGoogleToken(userId, { accountHint: params.accountHint });
  if (!token) {
    throw new Error("Google Calendar is not connected or authenticated.");
  }

  const body: Record<string, any> = {};
  if (event.summary) body.summary = event.summary;
  if (event.description) body.description = event.description;
  if (event.location) body.location = event.location;
  if (event.startTime) body.start = { dateTime: event.startTime };
  if (event.endTime) body.end = { dateTime: event.endTime };

  const response = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    }
  );

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Google Calendar update failed: ${response.status} ${text}`);
  }

  return response.json();
}
