import assert from "node:assert/strict";
import test from "node:test";

import { buildGoogleCalendarEventBody } from "./client";

test("calendar event body carries deterministic ID, timezone, attendees, and private metadata", () => {
  const body = buildGoogleCalendarEventBody({
    id: "rearv0123456789abcdef",
    summary: "Property viewing: Marina Heights 8B",
    startTime: "2026-08-25T10:00:00+05:30",
    endTime: "2026-08-25T10:30:00+05:30",
    timeZone: "Asia/Kolkata",
    attendees: [{ email: "client@example.com", displayName: "Client" }],
    guestsCanInviteOthers: false,
    privateExtendedProperties: { rearvyViewingId: "viewing-1" },
  });

  assert.equal(body.id, "rearv0123456789abcdef");
  assert.deepEqual(body.start, {
    dateTime: "2026-08-25T10:00:00+05:30",
    timeZone: "Asia/Kolkata",
  });
  assert.deepEqual(body.attendees, [
    { email: "client@example.com", displayName: "Client" },
  ]);
  assert.deepEqual(body.extendedProperties, {
    private: { rearvyViewingId: "viewing-1" },
  });
});

test("calendar event body rejects an invalid client-supplied event ID", () => {
  assert.throws(
    () =>
      buildGoogleCalendarEventBody({
        id: "contains-y",
        summary: "Invalid",
        startTime: "2026-08-25T10:00:00Z",
        endTime: "2026-08-25T10:30:00Z",
      }),
    /invalid format/i
  );
});

test("a Meet link is requested only when asked for, with a fresh request id each time", () => {
  const event = {
    summary: "Design review",
    startTime: "2026-10-08T14:00:00+05:30",
    endTime: "2026-10-08T14:30:00+05:30",
  };

  assert.equal("conferenceData" in buildGoogleCalendarEventBody(event), false);
  assert.equal("conferenceData" in buildGoogleCalendarEventBody({ ...event, addMeetLink: false }), false);

  const first = buildGoogleCalendarEventBody({ ...event, addMeetLink: true });
  const second = buildGoogleCalendarEventBody({ ...event, addMeetLink: true });
  assert.equal(first.conferenceData?.createRequest.conferenceSolutionKey.type, "hangoutsMeet");
  assert.ok(first.conferenceData?.createRequest.requestId);
  assert.notEqual(first.conferenceData?.createRequest.requestId, second.conferenceData?.createRequest.requestId);
});
