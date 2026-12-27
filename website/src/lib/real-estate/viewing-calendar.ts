import { createHash } from "node:crypto";

import type {
  RealEstateContact,
  RealEstateProperty,
  RealEstateViewing,
} from "@/lib/firebase/schema";
import type { GoogleCalendarEventInput } from "@/lib/integrations/google-calendar/client";

type GoogleCalendarEventRecord = {
  id?: unknown;
  summary?: unknown;
  status?: unknown;
  transparency?: unknown;
  start?: { dateTime?: unknown; date?: unknown } | null;
  end?: { dateTime?: unknown; date?: unknown } | null;
};

export type RealEstateCalendarConflict = {
  id: string;
  summary: string;
  start: string;
  end: string;
};

function eventBoundary(
  value: GoogleCalendarEventRecord["start"] | GoogleCalendarEventRecord["end"]
) {
  const raw = value?.dateTime || value?.date;
  if (typeof raw !== "string" || !raw) return null;
  const milliseconds = new Date(raw).getTime();
  return Number.isFinite(milliseconds) ? { raw, milliseconds } : null;
}

export function findRealEstateViewingConflicts(params: {
  events: unknown[];
  startAt: string;
  endAt: string;
  ignoreEventIds?: string[];
}): RealEstateCalendarConflict[] {
  const proposedStart = new Date(params.startAt).getTime();
  const proposedEnd = new Date(params.endAt).getTime();
  if (
    !Number.isFinite(proposedStart) ||
    !Number.isFinite(proposedEnd) ||
    proposedEnd <= proposedStart
  ) {
    throw new Error("The viewing has invalid start or end times.");
  }

  const ignored = new Set(params.ignoreEventIds || []);
  return params.events.flatMap((candidate): RealEstateCalendarConflict[] => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      return [];
    }
    const event = candidate as GoogleCalendarEventRecord;
    const id = typeof event.id === "string" ? event.id : "";
    if (
      (id && ignored.has(id)) ||
      event.status === "cancelled" ||
      event.transparency === "transparent"
    ) {
      return [];
    }

    const start = eventBoundary(event.start);
    const end = eventBoundary(event.end);
    if (!start || !end) return [];
    if (start.milliseconds >= proposedEnd || end.milliseconds <= proposedStart) {
      return [];
    }

    return [
      {
        id,
        summary:
          typeof event.summary === "string" && event.summary.trim()
            ? event.summary.trim()
            : "Busy",
        start: start.raw,
        end: end.raw,
      },
    ];
  });
}

export function buildRealEstateCalendarEventId(viewingId: string) {
  const digest = createHash("sha256").update(viewingId).digest("hex");
  // Google accepts base32hex characters (0-9 and a-v). Hex is a valid subset.
  return `rearv${digest}`;
}

export function getRealEstateViewingClientEmail(contact: RealEstateContact) {
  return contact.emails.find((email) => email.trim())?.trim().toLowerCase() || null;
}

export function buildRealEstateViewingCalendarEvent(params: {
  viewing: RealEstateViewing;
  contact: RealEstateContact;
  property: RealEstateProperty;
  notifyClient: boolean;
}): GoogleCalendarEventInput {
  const clientEmail = getRealEstateViewingClientEmail(params.contact);
  if (params.notifyClient && !clientEmail) {
    throw new Error(
      "The selected contact does not have an email address for the calendar invitation."
    );
  }

  return {
    id: buildRealEstateCalendarEventId(params.viewing.id),
    summary: `Property viewing: ${params.property.title}`,
    description: [
      `Contact: ${params.contact.full_name}`,
      `Property: ${params.property.title}`,
      `Viewing reference: ${params.viewing.id}`,
      "Scheduled from Rearvy after user approval.",
    ].join("\n"),
    startTime: String(params.viewing.start_at),
    endTime: String(params.viewing.end_at),
    timeZone: params.viewing.timezone,
    location: params.viewing.location || params.property.address_line,
    attendees:
      params.notifyClient && clientEmail
        ? [{ email: clientEmail, displayName: params.contact.full_name }]
        : [],
    guestsCanInviteOthers: false,
    guestsCanModify: false,
    guestsCanSeeOtherGuests: false,
    privateExtendedProperties: {
      rearvyViewingId: params.viewing.id,
      rearvyWorkspaceId: params.viewing.workspace_id,
    },
  };
}
