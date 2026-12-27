import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_REVIEW_PREFS,
  isQuietHour,
  normalizeReviewPrefs,
  reviewCalendar,
  reviewMail,
  type CalendarItem,
  type MailItem,
  type ReviewPrefs,
} from "./agent-review";
import { parseReviewState, runAgentReviews, type ReviewState } from "./agent-review-runner";

const NOW = new Date("2026-10-13T12:00:00Z");
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);
const hoursAhead = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);

test("reviews are off by default, and bad preferences fall back safely", () => {
  assert.equal(normalizeReviewPrefs(undefined).enabled, false);
  const prefs = normalizeReviewPrefs({ enabled: true, quietStartHour: 30, timezone: "Nowhere/City", apps: { gmail: false } });
  assert.equal(prefs.enabled, true);
  assert.equal(prefs.quietStartHour, DEFAULT_REVIEW_PREFS.quietStartHour);
  assert.equal(prefs.timezone, "UTC");
  assert.deepEqual(prefs.apps, { gmail: false, calendar: true });
});

test("quiet hours wrap past midnight and respect the owner's time zone", () => {
  const night: ReviewPrefs = { ...DEFAULT_REVIEW_PREFS, enabled: true, quietStartHour: 21, quietEndHour: 8 };
  assert.equal(isQuietHour(night, new Date("2026-10-13T23:00:00Z")), true);
  assert.equal(isQuietHour(night, new Date("2026-10-13T03:00:00Z")), true);
  assert.equal(isQuietHour(night, new Date("2026-10-13T12:00:00Z")), false);
  // 12:00 UTC is 17:30 in India, which is outside quiet hours, but 03:00 UTC is 08:30 there, also outside.
  const india = { ...night, timezone: "Asia/Kolkata" };
  assert.equal(isQuietHour(india, new Date("2026-10-13T03:00:00Z")), false);
  assert.equal(isQuietHour(india, new Date("2026-10-13T17:00:00Z")), true);
  assert.equal(isQuietHour({ ...night, quietEndHour: 21 }, new Date("2026-10-13T23:00:00Z")), false, "equal hours means none");
});

function mail(over: Partial<MailItem>): MailItem {
  return { threadId: "t1", from: "Meera <meera@acme.com>", subject: "Quote?", snippet: "Can you send the quote", receivedAt: hoursAgo(10), ...over };
}

test("mail waiting on the owner becomes one suggestion with a source link", () => {
  const [candidate] = reviewMail([mail({})], { now: NOW, ownerAddresses: ["me@x.com"] });
  assert.equal(candidate.key, "gmail:t1");
  assert.match(candidate.title, /Reply to Meera/);
  assert.match(candidate.why, /10 hours ago/);
  assert.equal(candidate.evidence[0].href, "https://mail.google.com/mail/u/0/#all/t1");
  assert.ok(candidate.checked.length > 0, "says what was checked");
});

test("mail is skipped when too new, too old, not a request, from the owner, or already answered", () => {
  const owner = ["me@x.com"];
  assert.equal(reviewMail([mail({ receivedAt: hoursAgo(2) })], { now: NOW, ownerAddresses: owner }).length, 0, "too new");
  assert.equal(reviewMail([mail({ receivedAt: hoursAgo(100) })], { now: NOW, ownerAddresses: owner }).length, 0, "too old");
  assert.equal(reviewMail([mail({ subject: "Thanks", snippet: "Received, thank you" })], { now: NOW, ownerAddresses: owner }).length, 0, "no request");
  assert.equal(reviewMail([mail({ from: "me@x.com" })], { now: NOW, ownerAddresses: owner }).length, 0, "own message");
  const answered = [mail({}), mail({ from: "Me <me@x.com>", receivedAt: hoursAgo(5), subject: "Re: Quote?", snippet: "Sent" })];
  assert.equal(reviewMail(answered, { now: NOW, ownerAddresses: owner }).length, 0, "already replied");
  const twoInThread = [mail({}), mail({ receivedAt: hoursAgo(8), snippet: "Any update?" })];
  assert.equal(reviewMail(twoInThread, { now: NOW, ownerAddresses: owner }).length, 1, "one nudge per thread");
});

function event(over: Partial<CalendarItem>): CalendarItem {
  return { id: "e1", title: "Pricing review", start: hoursAhead(5), allDay: false, description: "", attendeeCount: 3, link: "https://calendar.google.com/e1", declined: false, ...over };
}

test("meetings with others and no agenda get a prepare suggestion; the rest do not", () => {
  const [candidate] = reviewCalendar([event({})], { now: NOW });
  assert.equal(candidate.key, "calendar:e1");
  assert.match(candidate.why, /no agenda/);
  assert.equal(candidate.evidence[0].href, "https://calendar.google.com/e1");

  assert.equal(reviewCalendar([event({ description: "Agenda: pricing tiers, discounts, rollout dates" })], { now: NOW }).length, 0, "has an agenda");
  assert.equal(reviewCalendar([event({ attendeeCount: 1 })], { now: NOW }).length, 0, "solo");
  assert.equal(reviewCalendar([event({ start: hoursAhead(1) })], { now: NOW }).length, 0, "too soon to prepare");
  assert.equal(reviewCalendar([event({ start: hoursAhead(30) })], { now: NOW }).length, 0, "too far");
  assert.equal(reviewCalendar([event({ allDay: true })], { now: NOW }).length, 0, "all day");
  assert.equal(reviewCalendar([event({ declined: true })], { now: NOW }).length, 0, "declined");
});

function runnerSetup(options: { state?: Partial<ReviewState>; suppressed?: boolean; mailFails?: boolean } = {}) {
  const state: ReviewState = {
    prefs: { ...DEFAULT_REVIEW_PREFS, enabled: true, quietStartHour: 0, quietEndHour: 0 },
    lastReviewAt: null,
    day: null,
    countToday: 0,
    ...options.state,
  };
  const created: string[] = [];
  const saved: unknown[] = [];
  const run = () =>
    runAgentReviews({
      store: { listEnabled: async () => [{ userId: "u1", state }], save: async (_id, value) => void saved.push(value) },
      sources: {
        mail: async () => {
          if (options.mailFails) throw new Error("gmail down");
          return { items: [mail({}), mail({ threadId: "t2" }), mail({ threadId: "t3" })], ownerAddresses: ["me@x.com"] };
        },
        calendar: async () => [event({})],
      },
      isSuppressed: async () => options.suppressed === true,
      notify: async (_user, candidate) => {
        if (created.includes(candidate.key)) return false;
        created.push(candidate.key);
        return true;
      },
      now: () => NOW,
    });
  return { run, created, saved };
}

test("a review makes at most two suggestions and remembers when it ran", async () => {
  const { run, created, saved } = runnerSetup();
  const report = await run();
  assert.equal(report.suggestionsCreated, 2);
  assert.equal(created.length, 2);
  assert.deepEqual(saved[0], { lastReviewAt: NOW.toISOString(), day: "2026-10-13", countToday: 2 });
});

test("it holds back inside the minimum gap, quiet hours, and the daily limit", async () => {
  assert.equal((await runnerSetup({ state: { lastReviewAt: hoursAgo(1).toISOString() } }).run()).accountsChecked, 0, "reviewed an hour ago");

  const quiet = runnerSetup({ state: { prefs: { ...DEFAULT_REVIEW_PREFS, enabled: true, quietStartHour: 9, quietEndHour: 15 } } });
  const quietReport = await quiet.run();
  assert.equal(quietReport.skipped, 1);
  assert.equal(quiet.created.length, 0);

  const full = runnerSetup({ state: { day: "2026-10-13", countToday: 5 } });
  assert.equal((await full.run()).suggestionsCreated, 0, "already five today");
  const fresh = runnerSetup({ state: { day: "2026-10-12", countToday: 5 } });
  assert.equal((await fresh.run()).suggestionsCreated, 2, "a new day resets the count");
});

test("dismissed suggestions stay quiet, a failing app does not stop the others, and a disabled account is ignored", async () => {
  assert.equal((await runnerSetup({ suppressed: true }).run()).suggestionsCreated, 0);

  const broken = runnerSetup({ mailFails: true });
  const report = await broken.run();
  assert.equal(report.sourceErrors, 1);
  assert.deepEqual(broken.created, ["calendar:e1"]);

  const off = runnerSetup({ state: { prefs: { ...DEFAULT_REVIEW_PREFS, enabled: false } } });
  assert.equal((await off.run()).accountsChecked, 0);
});

test("stored state is read defensively", () => {
  const state = parseReviewState({ enabled: true, last_review_at: "2026-10-13T08:00:00Z", day: "2026-10-13", count_today: 3, quietStartHour: 22 });
  assert.equal(state.prefs.enabled, true);
  assert.equal(state.prefs.quietStartHour, 22);
  assert.equal(state.countToday, 3);
  assert.equal(parseReviewState(null).prefs.enabled, false);
});
