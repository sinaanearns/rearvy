const E164_PHONE_NUMBER = /^\+[1-9]\d{7,14}$/;
const MAX_MEETING_ID_LENGTH = 160;

export type OutboundCallRequest = {
  to: string;
  meetingId: string | null;
};

export type ParsedOutboundCallRequest =
  | { ok: true; value: OutboundCallRequest }
  | { ok: false; error: string };

export function parseOutboundCallRequest(
  body: Record<string, unknown>
): ParsedOutboundCallRequest {
  const to = typeof body.to === "string" ? body.to.trim() : "";
  if (!E164_PHONE_NUMBER.test(to)) {
    return {
      ok: false,
      error: "Provide a valid phone number in E.164 format.",
    };
  }

  const rawMeetingId =
    typeof body.meetingId === "string" ? body.meetingId.trim() : "";
  const meetingId = rawMeetingId.slice(0, MAX_MEETING_ID_LENGTH) || null;

  return {
    ok: true,
    value: { to, meetingId },
  };
}

export function createUnavailableOutboundCallResult() {
  return {
    status: 501 as const,
    body: {
      success: false,
      code: "outbound_call_unavailable",
      error:
        "Outbound calling is unavailable until a verified call bridge is enabled.",
    },
  };
}
