import assert from "node:assert/strict";
import test from "node:test";

import { evaluateOutboundCall } from "./compliance";
import { localHourIn, strictestRecipientHour } from "./time";

test("local hours are computed in the named zone, including daylight saving", () => {
  assert.equal(localHourIn("Asia/Kolkata", new Date("2026-10-13T04:30:00Z")), 10, "India is UTC+5:30");
  assert.equal(localHourIn("Europe/London", new Date("2026-07-01T12:00:00Z")), 13, "British summer time");
  assert.equal(localHourIn("Europe/London", new Date("2026-12-01T12:00:00Z")), 12);
  assert.equal(localHourIn("America/Los_Angeles", new Date("2026-10-13T20:00:00Z")), 13);
});

test("India has one zone, so its hour is simply the local one", () => {
  assert.equal(strictestRecipientHour("IN", new Date("2026-10-13T04:30:00Z")), 10);
  assert.equal(strictestRecipientHour("in", new Date("2026-10-13T04:30:00Z")), 10);
});

test("a US call is only inside calling hours if it is inside them in every US zone", () => {
  // 19:00 UTC in October: 15:00 Eastern, 12:00 Pacific, 09:00 Hawaii: fine everywhere.
  const fine = strictestRecipientHour("US", new Date("2026-10-13T19:00:00Z"));
  assert.ok(fine >= 8 && fine < 21);

  // 15:00 UTC: 11:00 Eastern but 05:00 Hawaii, too early there, so it is refused.
  const tooEarlyInHawaii = strictestRecipientHour("US", new Date("2026-10-13T15:00:00Z"));
  assert.ok(tooEarlyInHawaii < 8, `expected an out-of-hours hour, got ${tooEarlyInHawaii}`);

  // 02:00 UTC: 22:00 Eastern, too late there even though it is evening in Hawaii.
  const tooLateEast = strictestRecipientHour("US", new Date("2026-10-13T02:00:00Z"));
  assert.ok(tooLateEast >= 21 || tooLateEast < 8);
});

test("an unsupported country gets an hour no rule accepts", () => {
  assert.equal(strictestRecipientHour("FR", new Date()), -1);
});

test("the strictest hour feeds the compliance gate: the same instant is allowed in India and refused in the US", () => {
  const base = { purpose: "service" as const, onDoNotCallRegister: false, hasConsent: true, confidence: 0.9, recording: false };
  const at = new Date("2026-10-13T04:30:00Z"); // 10:00 in India, evening or night in the US
  assert.equal(
    evaluateOutboundCall({ ...base, country: "IN", enabledCountries: ["IN"], recipientLocalHour: strictestRecipientHour("IN", at) }).allowed,
    true
  );
  assert.equal(
    evaluateOutboundCall({ ...base, country: "US", enabledCountries: ["US"], recipientLocalHour: strictestRecipientHour("US", at) }).allowed,
    false
  );
});
