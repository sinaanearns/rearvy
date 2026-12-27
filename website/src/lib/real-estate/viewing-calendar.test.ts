import assert from "node:assert/strict";
import test from "node:test";

import type {
  RealEstateContact,
  RealEstateProperty,
  RealEstateViewing,
} from "@/lib/firebase/schema";
import {
  buildRealEstateCalendarEventId,
  buildRealEstateViewingCalendarEvent,
  findRealEstateViewingConflicts,
} from "./viewing-calendar";

const contact = {
  id: "contact-1",
  full_name: "Sarah Khan",
  emails: ["Sarah@Example.com"],
} as RealEstateContact;

const property = {
  id: "property-1",
  title: "Marina Heights 8B",
  address_line: "8 Marina Road, Mumbai",
} as RealEstateProperty;

const viewing = {
  id: "org-test-contact-1-property-1-2026-08-25",
  workspace_id: "org:test",
  start_at: "2026-08-25T10:00:00+05:30",
  end_at: "2026-08-25T10:30:00+05:30",
  timezone: "Asia/Kolkata",
  location: "8 Marina Road, Mumbai",
} as RealEstateViewing;

test("finds only calendar events that overlap the viewing", () => {
  const conflicts = findRealEstateViewingConflicts({
    events: [
      {
        id: "busy-1",
        summary: "Inspection",
        start: { dateTime: "2026-08-25T09:50:00+05:30" },
        end: { dateTime: "2026-08-25T10:10:00+05:30" },
      },
      {
        id: "ends-at-start",
        start: { dateTime: "2026-08-25T09:30:00+05:30" },
        end: { dateTime: "2026-08-25T10:00:00+05:30" },
      },
      {
        id: "transparent",
        transparency: "transparent",
        start: { dateTime: "2026-08-25T10:00:00+05:30" },
        end: { dateTime: "2026-08-25T11:00:00+05:30" },
      },
    ],
    startAt: String(viewing.start_at),
    endAt: String(viewing.end_at),
  });

  assert.deepEqual(conflicts, [
    {
      id: "busy-1",
      summary: "Inspection",
      start: "2026-08-25T09:50:00+05:30",
      end: "2026-08-25T10:10:00+05:30",
    },
  ]);
});

test("builds a stable Google-compatible event ID", () => {
  const first = buildRealEstateCalendarEventId(viewing.id);
  const second = buildRealEstateCalendarEventId(viewing.id);
  assert.equal(first, second);
  assert.match(first, /^[0-9a-v]{5,1024}$/);
});

test("builds an attendee invite only when client notification is approved", () => {
  const invited = buildRealEstateViewingCalendarEvent({
    viewing,
    contact,
    property,
    notifyClient: true,
  });
  const privateEvent = buildRealEstateViewingCalendarEvent({
    viewing,
    contact,
    property,
    notifyClient: false,
  });

  assert.deepEqual(invited.attendees, [
    { email: "sarah@example.com", displayName: "Sarah Khan" },
  ]);
  assert.deepEqual(privateEvent.attendees, []);
  assert.equal(invited.timeZone, "Asia/Kolkata");
  assert.equal(invited.privateExtendedProperties?.rearvyViewingId, viewing.id);
});
