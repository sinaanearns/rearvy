import assert from "node:assert/strict";
import test from "node:test";

import {
  createUnavailableOutboundCallResult,
  parseOutboundCallRequest,
} from "./outbound-call";

test("outbound calling accepts only a bounded E.164 destination", () => {
  assert.deepEqual(
    parseOutboundCallRequest({ to: "  +14155552671 ", meetingId: "meeting_123" }),
    {
      ok: true,
      value: {
        to: "+14155552671",
        meetingId: "meeting_123",
      },
    }
  );

  assert.deepEqual(parseOutboundCallRequest({ to: "415-555-2671" }), {
    ok: false,
    error: "Provide a valid phone number in E.164 format.",
  });
});

test("an unavailable outbound-call bridge never reports a successful call", () => {
  const result = createUnavailableOutboundCallResult();

  assert.equal(result.status, 501);
  assert.deepEqual(result.body, {
    success: false,
    code: "outbound_call_unavailable",
    error:
      "Outbound calling is unavailable until a verified call bridge is enabled.",
  });
});
