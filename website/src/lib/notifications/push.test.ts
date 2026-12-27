import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPushMessage,
  buildPushDeliveryMessages,
  DEFAULT_NOTIFICATION_PREFERENCES,
  isWithinQuietHours,
  localHourIn,
  normalizeNotificationPreferences,
  normalizePushToken,
  shouldSendPush,
  tokensToPrune,
  withAgentNotifications,
  type NotificationPreferences,
} from "./push";

const NOW = "2026-08-28T12:00:00.000Z";
const TOKEN = "f".repeat(64);

function preferences(
  overrides: Partial<NotificationPreferences> = {}
): NotificationPreferences {
  return {
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    push_enabled: true,
    ...overrides,
  };
}

const ALERT = {
  id: "alert_1",
  title: "Mission needs approval",
  summary: "A publish action is waiting for your review.",
  severity: "warning" as const,
  source: "mission",
  is_read: false,
  chat_id: "chat_1",
  project_id: null,
};

test("push is off until a user turns it on", () => {
  assert.equal(DEFAULT_NOTIFICATION_PREFERENCES.push_enabled, false);
  const decision = shouldSendPush(ALERT, DEFAULT_NOTIFICATION_PREFERENCES);
  assert.equal(decision.send, false);
  assert.match(decision.reason, /turned off/);
});

test("an enabled preference sends a matching alert", () => {
  const decision = shouldSendPush(ALERT, preferences());
  assert.equal(decision.send, true);
});

test("a severity outside the policy is stored but not pushed", () => {
  const decision = shouldSendPush(
    { ...ALERT, severity: "info" },
    preferences()
  );
  assert.equal(decision.send, false);
  assert.match(decision.reason, /not set to notify/);
});

test("a muted source is never pushed", () => {
  const decision = shouldSendPush(ALERT, preferences({ muted_sources: ["mission"] }));
  assert.equal(decision.send, false);
  assert.match(decision.reason, /muted/);
});

test("an already-read alert does not interrupt", () => {
  assert.equal(shouldSendPush({ ...ALERT, is_read: true }, preferences()).send, false);
});

test("no registered device means nothing is sent", () => {
  const decision = shouldSendPush(ALERT, preferences(), { hasTokens: false });
  assert.equal(decision.send, false);
  assert.match(decision.reason, /No device is registered/);
});

test("quiet hours suppress a normal alert", () => {
  const quiet = preferences({
    quiet_hours_start: 22,
    quiet_hours_end: 7,
    timezone: "UTC",
  });
  const decision = shouldSendPush(ALERT, quiet, {
    at: new Date("2026-08-28T23:30:00.000Z"),
  });
  assert.equal(decision.send, false);
  assert.match(decision.reason, /Quiet hours/);
});

test("an override severity still gets through quiet hours", () => {
  const quiet = preferences({
    quiet_hours_start: 22,
    quiet_hours_end: 7,
    quiet_hours_override_severities: ["warning"],
  });
  const decision = shouldSendPush(ALERT, quiet, {
    at: new Date("2026-08-28T23:30:00.000Z"),
  });
  assert.equal(decision.send, true);
  assert.match(decision.reason, /override quiet hours/);
});

test("a quiet window that wraps midnight covers both sides of it", () => {
  const overnight = preferences({ quiet_hours_start: 22, quiet_hours_end: 7 });
  assert.equal(
    isWithinQuietHours(overnight, new Date("2026-08-28T23:00:00.000Z")),
    true
  );
  assert.equal(
    isWithinQuietHours(overnight, new Date("2026-08-28T03:00:00.000Z")),
    true
  );
  assert.equal(
    isWithinQuietHours(overnight, new Date("2026-08-28T12:00:00.000Z")),
    false
  );
});

test("a same-day quiet window covers only that range", () => {
  const daytime = preferences({ quiet_hours_start: 9, quiet_hours_end: 17 });
  assert.equal(
    isWithinQuietHours(daytime, new Date("2026-08-28T10:00:00.000Z")),
    true
  );
  assert.equal(
    isWithinQuietHours(daytime, new Date("2026-08-28T18:00:00.000Z")),
    false
  );
  // The end hour itself is outside the window.
  assert.equal(
    isWithinQuietHours(daytime, new Date("2026-08-28T17:00:00.000Z")),
    false
  );
});

test("quiet hours respect the user's timezone, not the server's", () => {
  const tokyo = preferences({
    quiet_hours_start: 22,
    quiet_hours_end: 7,
    timezone: "Asia/Tokyo",
  });
  // 15:00 UTC is midnight in Tokyo, which is inside the quiet window.
  assert.equal(
    isWithinQuietHours(tokyo, new Date("2026-08-28T15:00:00.000Z")),
    true
  );
  assert.equal(
    isWithinQuietHours(tokyo, new Date("2026-08-28T03:00:00.000Z")),
    false
  );
});

test("an unusable timezone falls back to UTC instead of throwing", () => {
  assert.equal(
    localHourIn("Not/AZone", new Date("2026-08-28T14:00:00.000Z")),
    14
  );
});

test("an unset or equal quiet window is never active", () => {
  assert.equal(isWithinQuietHours(preferences(), new Date(NOW)), false);
  assert.equal(
    isWithinQuietHours(
      preferences({ quiet_hours_start: 9, quiet_hours_end: 9 }),
      new Date(NOW)
    ),
    false
  );
});

test("preferences normalize from partial or hostile input", () => {
  const normalized = normalizeNotificationPreferences({
    push_enabled: "yes",
    severities: ["warning", "nonsense"],
    muted_sources: ["mission", "mission", "", 7],
    quiet_hours_start: 25,
    quiet_hours_end: -1,
    timezone: 42,
    quiet_hours_override_severities: ["critical"],
  });
  assert.equal(normalized.push_enabled, false);
  assert.deepEqual(normalized.severities, ["warning"]);
  assert.deepEqual(normalized.muted_sources, ["mission"]);
  assert.equal(normalized.quiet_hours_start, null);
  assert.equal(normalized.quiet_hours_end, null);
  assert.equal(normalized.timezone, "UTC");
  assert.deepEqual(normalized.quiet_hours_override_severities, []);
});

test("preferences normalize from nothing at all", () => {
  assert.deepEqual(
    normalizeNotificationPreferences(null),
    DEFAULT_NOTIFICATION_PREFERENCES
  );
});

test("unset quiet hours survive saving a complete preferences object", () => {
  const normalized = normalizeNotificationPreferences(DEFAULT_NOTIFICATION_PREFERENCES);
  assert.equal(normalized.quiet_hours_start, null);
  assert.equal(normalized.quiet_hours_end, null);
  assert.equal(normalizeNotificationPreferences({ quiet_hours_start: 0 }).quiet_hours_start, 0);
});

test("agent notification changes preserve quiet hours and unrelated mutes", () => {
  const original = preferences({
    quiet_hours_start: 22,
    quiet_hours_end: 7,
    timezone: "Asia/Calcutta",
    severities: ["warning"],
    muted_sources: ["work-agent", "email"],
  });
  const enabled = withAgentNotifications(original, true);
  assert.deepEqual(enabled, { ...original, muted_sources: ["email"] });
  assert.deepEqual(withAgentNotifications(enabled, false), {
    ...original, muted_sources: ["email", "work-agent"],
  });
  assert.deepEqual(original.muted_sources, ["work-agent", "email"]);
  assert.equal(withAgentNotifications(DEFAULT_NOTIFICATION_PREFERENCES, false).push_enabled, false);
});

test("browser pushes use one custom display while native pushes retain FCM display", () => {
  const message = buildPushMessage(ALERT, { href: "/work/autonomous" });
  const tokens = ["web", "desktop", "android", "ios"].map((platform) =>
    normalizePushToken({ token: TOKEN, platform }, NOW)!
  );
  const deliveries = buildPushDeliveryMessages(message, tokens);
  assert.equal(deliveries[0].notification, undefined);
  assert.equal(deliveries[1].notification, undefined);
  assert.deepEqual(deliveries[2].notification, { title: message.title, body: message.body });
  assert.deepEqual(deliveries[3].notification, { title: message.title, body: message.body });
  for (const delivery of deliveries) {
    assert.equal(delivery.data.title, message.title);
    assert.equal(delivery.data.body, message.body);
    assert.equal(delivery.data.href, "/work/autonomous");
  }
});

test("only a plausible registration token is stored", () => {
  const valid = normalizePushToken(
    { token: TOKEN, platform: "android", label: "Pixel" },
    NOW
  );
  assert.equal(valid?.token, TOKEN);
  assert.equal(valid?.platform, "android");
  assert.equal(valid?.label, "Pixel");
  assert.equal(valid?.last_seen_at, NOW);

  assert.equal(normalizePushToken({ token: "short" }, NOW), null);
  assert.equal(normalizePushToken({ token: `${TOKEN} extra` }, NOW), null);
  assert.equal(normalizePushToken(null, NOW), null);
});

test("meeting reminders expire when the meeting starts", () => {
  const message = buildPushMessage({ ...ALERT, source: "meeting-reminder" });
  const device = normalizePushToken({ token: TOKEN, platform: "android" }, NOW)!;
  const nowMs = Date.parse(NOW);
  const expiresAt = nowMs + 300_000;
  const deliveries = buildPushDeliveryMessages(message, [device], { expiresAt, nowMs });
  assert.equal(deliveries[0]?.android?.ttl, 300_000);
  assert.deepEqual(buildPushDeliveryMessages(message, [device], { expiresAt, nowMs: expiresAt }), []);
});

test("an unknown platform defaults to web", () => {
  const token = normalizePushToken({ token: TOKEN, platform: "toaster" }, NOW);
  assert.equal(token?.platform, "web");
  assert.equal(token?.label, "web device");
});

test("a push payload carries only strings and stays short", () => {
  const message = buildPushMessage(
    { ...ALERT, summary: "x".repeat(500) },
    { href: "/chat/chat_1" }
  );
  assert.equal(message.title, "Mission needs approval");
  assert.equal(message.body.length, 240);
  assert.equal(message.data.href, "/chat/chat_1");
  assert.equal(message.data.projectId, "");
  for (const value of Object.values(message.data)) {
    assert.equal(typeof value, "string");
  }
});

test("only permanently invalid tokens are pruned", () => {
  const tokens = ["a", "b", "c", "d"];
  const pruned = tokensToPrune(tokens, [
    { success: true },
    { success: false, error: { code: "messaging/registration-token-not-registered" } },
    { success: false, error: { code: "messaging/internal-error" } },
    { success: false, error: { code: "messaging/invalid-argument" } },
  ]);
  assert.deepEqual(pruned, ["b", "d"]);
});

test("a missing delivery response prunes nothing", () => {
  assert.deepEqual(tokensToPrune(["a", "b"], []), []);
});
