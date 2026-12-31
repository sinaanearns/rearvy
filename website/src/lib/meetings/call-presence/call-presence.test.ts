import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";

import {
  DEFAULT_MARIA_CALL_BOT_NAME,
  detectMariaWakeWord,
  extractMeetingFromCalendarEvent,
  initialsForAttendee,
  normalizeBotDisplayName,
  normalizePresenceMode,
  normalizeVoiceMode,
  parseMeetingUrl,
  requiresBotOnCall,
  runsPrivateBackground,
} from "./types";
import { Webhook } from "standardwebhooks";
import { mapCallStatus, resolveMeetingBotProvider, verifyWebhookSignature } from "./provider";
import {
  MARIA_PRIVATE_BACKGROUND_SYSTEM,
  MARIA_PUBLIC_CALL_SYSTEM,
} from "./brain";

describe("Recall meeting participation", () => {
  it("verifies signed deliveries and rejects changes, stale timestamps and unsigned fallback", () => {
    const secret = "whsec_" + Buffer.alloc(32, 7).toString("base64");
    const body = JSON.stringify({ event: "transcript.data" });
    for (const prefix of ["webhook", "svix"]) {
      for (const age of [0, 600]) {
        const time = new Date(Date.now() - age * 1000);
        const headers = new Headers({
          [prefix + "-id"]: "msg_test",
          [prefix + "-timestamp"]: String(Math.floor(time.getTime() / 1000)),
          [prefix + "-signature"]: new Webhook(secret).sign("msg_test", time, body),
        });
        assert.equal(verifyWebhookSignature(body, null, secret, headers), age === 0);
        assert.equal(verifyWebhookSignature(body + " ", null, secret, headers), false);
      }
    }
    const legacy = createHmac("sha256", secret).update(body).digest("hex");
    assert.equal(verifyWebhookSignature(body, legacy, secret), false);
  });

  it("waits for bot.done to finalize notes", () => {
    assert.equal(mapCallStatus("bot.in_call_recording"), "in_call");
    assert.equal(mapCallStatus("bot.call_ended"), "leaving");
    assert.equal(mapCallStatus("bot.done"), "ended");
    assert.equal(mapCallStatus("bot.fatal"), "failed");
    assert.equal(mapCallStatus("bot.recording_permission_denied"), null);
  });

  it("enables on-demand audio and subscribes only to final transcript turns", async (t) => {
    const key = process.env.RECALL_API_KEY;
    t.after(() => {
      if (key === undefined) delete process.env.RECALL_API_KEY;
      else process.env.RECALL_API_KEY = key;
    });
    process.env.RECALL_API_KEY = "test";
    t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
      const config = JSON.parse(String(init.body));
      const audio = config.automatic_audio_output.in_call_recording.data;
      assert.equal(audio.kind, "mp3");
      assert.equal(Buffer.from(audio.b64_data, "base64")[0], 0xff);
      assert.deepEqual(config.recording_config.realtime_endpoints[0].events, ["transcript.data"]);
      return Response.json({ id: "test-bot" });
    });
    const provider = resolveMeetingBotProvider("recall");
    assert.ok(provider);
    await provider.joinCall({
      sessionId: "test", meetingUrl: "https://zoom.us/j/123456789",
      webhookUrl: "https://example.org/webhook", botDisplayName: "Maria (Rearvy)",
    });
  });
});

describe("Maria (Rearvy) call presence URL validation", () => {
  it("accepts valid Google Meet, Zoom, and Microsoft Teams HTTPS links", () => {
    assert.deepEqual(parseMeetingUrl("https://meet.google.com/abc-defg-hij"), {
      url: "https://meet.google.com/abc-defg-hij",
      platform: "google_meet",
    });

    assert.deepEqual(parseMeetingUrl("meet.google.com/xyz-1234-abc"), {
      url: "https://meet.google.com/xyz-1234-abc",
      platform: "google_meet",
    });

    assert.deepEqual(parseMeetingUrl("https://us02web.zoom.us/j/81234567890?pwd=abc"), {
      url: "https://us02web.zoom.us/j/81234567890?pwd=abc",
      platform: "zoom",
    });

    assert.deepEqual(
      parseMeetingUrl("https://teams.microsoft.com/l/meetup-join/19%3ameeting_12345"),
      {
        url: "https://teams.microsoft.com/l/meetup-join/19%3ameeting_12345",
        platform: "teams",
      }
    );
  });

  it("rejects non-HTTPS, non-allowlisted domains, and SSRF targets", () => {
    assert.equal(parseMeetingUrl("http://meet.google.com/abc-defg-hij"), null);
    assert.equal(parseMeetingUrl("https://127.0.0.1/meet"), null);
    assert.equal(parseMeetingUrl("https://localhost:3000/j/123"), null);
    assert.equal(parseMeetingUrl("https://evil.com/meet.google.com/abc-defg-hij"), null);
    assert.equal(parseMeetingUrl("https://zoom.us/pricing"), null);
    assert.equal(parseMeetingUrl("https://meet.google.com/"), null);
    assert.equal(parseMeetingUrl(""), null);
  });
});

describe("Calendar event extraction", () => {
  it("extracts meeting link from hangoutLink and formats attendee initials", () => {
    const item = extractMeetingFromCalendarEvent({
      id: "evt_2026_review",
      summary: "2026 year in review",
      start: { dateTime: "2026-11-30T10:00:00Z" },
      end: { dateTime: "2026-11-30T10:45:00Z" },
      hangoutLink: "https://meet.google.com/abc-defg-hij",
      attendees: [
        { displayName: "Rosa Alvarez", email: "rosa@example.com" },
        { displayName: "Daniel", email: "daniel@example.com" },
        { email: "julia.chen@example.com" },
      ],
    });

    assert.ok(item);
    assert.equal(item.calendarEventId, "evt_2026_review");
    assert.equal(item.title, "2026 year in review");
    assert.equal(item.platform, "google_meet");
    assert.equal(item.attendees.length, 3);
    assert.equal(item.attendees[0].initials, "RA");
    assert.equal(item.attendees[1].initials, "DA");
    assert.equal(item.attendees[2].initials, "JC");
  });

  it("extracts Zoom link embedded inside description text", () => {
    const item = extractMeetingFromCalendarEvent({
      id: "evt_zoom_1",
      summary: "Investor sync",
      start: { dateTime: "2026-11-30T14:00:00Z" },
      end: { dateTime: "2026-11-30T14:30:00Z" },
      description: "Join Zoom: https://us05web.zoom.us/j/9988776655?pwd=secret",
    });

    assert.ok(item);
    assert.equal(item.platform, "zoom");
    assert.equal(item.meetingUrl, "https://us05web.zoom.us/j/9988776655?pwd=secret");
  });

  it("returns null when event has no supported call URL", () => {
    const item = extractMeetingFromCalendarEvent({
      id: "evt_lunch",
      summary: "Team lunch",
      start: { dateTime: "2026-11-30T12:00:00Z" },
      end: { dateTime: "2026-11-30T13:00:00Z" },
      location: "Downtown Cafe",
    });
    assert.equal(item, null);
  });
});

describe("Mode normalizers, default naming, and wake word detection", () => {
  it("defaults bot name to Maria (Rearvy) and sanitizes custom names", () => {
    assert.equal(DEFAULT_MARIA_CALL_BOT_NAME, "Maria (Rearvy)");
    assert.equal(normalizeBotDisplayName(undefined), "Maria (Rearvy)");
    assert.equal(normalizeBotDisplayName("   "), "Maria (Rearvy)");
    assert.equal(normalizeBotDisplayName("Maria (Rearvy)\u0000"), "Maria (Rearvy)");
  });

  it("normalizes all three presence modes and capability flags", () => {
    assert.equal(normalizePresenceMode("on_call"), "on_call");
    assert.equal(normalizePresenceMode("silent"), "background_anonymous");
    assert.equal(normalizePresenceMode("anonymous"), "background_anonymous");
    assert.equal(normalizePresenceMode("hybrid"), "both");
    assert.equal(normalizePresenceMode(undefined), "both");

    assert.equal(requiresBotOnCall("on_call"), true);
    assert.equal(runsPrivateBackground("on_call"), false);
    assert.equal(requiresBotOnCall("background_anonymous"), false);
    assert.equal(runsPrivateBackground("background_anonymous"), true);
    assert.equal(requiresBotOnCall("both"), true);
    assert.equal(runsPrivateBackground("both"), true);
  });

  it("normalizes voice mode", () => {
    assert.equal(normalizeVoiceMode(undefined), "muted_until_asked");
    assert.equal(normalizeVoiceMode("wake_word_active"), "wake_word_active");
    assert.equal(normalizeVoiceMode("muted"), "muted_until_asked");
  });

  it("detects live wake-word phrases directed at Maria (Rearvy)", () => {
    assert.equal(
      detectMariaWakeWord("Hey Maria, what did we agree on for Q3 pricing?"),
      "what did we agree on for Q3 pricing?"
    );
    assert.equal(
      detectMariaWakeWord("Maria (Rearvy), summarize the last five minutes"),
      "summarize the last five minutes"
    );
    assert.equal(
      detectMariaWakeWord("Okay Rearvy, draft a follow-up email"),
      "draft a follow-up email"
    );
    assert.equal(detectMariaWakeWord("Let's review the roadmap next Tuesday."), null);
  });

  it("computes clean initials", () => {
    assert.equal(initialsForAttendee("Sina Ahmad"), "SA");
    assert.equal(initialsForAttendee("maria@rearvy.com"), "MA");
    assert.equal(initialsForAttendee(""), "?");
  });
});

describe("Webhook signature verification & Public/Private firewall prompts", () => {
  it("validates HMAC-SHA256 webhook signatures in constant time", () => {
    const secret = "super-secret-webhook-key-2026";
    const body = JSON.stringify({ trigger: "transcript.update", bot_id: "bot_123" });
    const sig = createHmac("sha256", secret).update(body, "utf8").digest("hex");

    assert.equal(verifyWebhookSignature(body, sig, secret), true);
    assert.equal(verifyWebhookSignature(body, `sha256=${sig}`, secret), true);
    assert.equal(verifyWebhookSignature(body, "deadbeef", secret), false);
    assert.equal(verifyWebhookSignature(body, sig, undefined), false);
    assert.equal(verifyWebhookSignature(body, null, secret), false);
  });

  it("enforces strict public vs owner-private isolation in system prompts", () => {
    assert.match(MARIA_PUBLIC_CALL_SYSTEM, /PRIVACY FIREWALL/i);
    assert.match(MARIA_PUBLIC_CALL_SYSTEM, /NEVER reveal private copilot/i);
    assert.match(MARIA_PRIVATE_BACKGROUND_SYSTEM, /OWNER-PRIVATE/i);
  });
});
