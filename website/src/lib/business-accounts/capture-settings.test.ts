import assert from "node:assert/strict";
import test from "node:test";

import { CAPTURE_NOTICE_VERSION, evaluateCapture, withCurrentNotice } from "../capture/policy";
import { createFakeAuth, createMemoryStore } from "./memory-store.test-support";
import { BusinessAccountsError, createBusinessAccounts } from "./service";

async function setup(now = new Date("2026-10-13T09:00:00Z")) {
  const memory = createMemoryStore();
  const fake = createFakeAuth();
  const events: string[] = [];
  let current = now;
  const accounts = createBusinessAccounts({
    store: memory.store,
    auth: fake.auth,
    audit: async (event) => {
      events.push(event.action);
    },
    now: () => current,
    emailDomain: "members.example.test",
  });
  await accounts.createBusiness({ id: "acme", name: "Acme", platformCeilingUsdMonthly: 100 });
  const owner = await accounts.issueOwnerInvite("acme");
  await accounts.acceptInvite({ token: owner.token, password: "a-long-password" });
  const invite = await accounts.issueEmployeeInvite("acme");
  await accounts.acceptInvite({ token: invite.token, employeeName: "sam", password: "a-long-password" });
  return { ...memory, accounts, events, setNow: (value: Date) => (current = value) };
}

test("capture is off until the owner enables it, and enabling stamps the current notice version", async () => {
  const { accounts, businesses, events } = await setup();
  assert.equal(businesses.get("acme")?.capture, undefined);

  const policy = await accounts.setCapturePolicy("acme", { enabled: true, excludedApps: [" Figma ", "figma", "", "Notes"] });
  assert.deepEqual(policy, { enabled: true, noticeVersion: CAPTURE_NOTICE_VERSION, excludedApps: ["Figma", "figma", "Notes"] });
  assert.equal(events.at(-1), "capture.enable");

  const off = await accounts.setCapturePolicy("acme", { enabled: false });
  assert.equal(off.enabled, false);
  assert.deepEqual(off.excludedApps, ["Figma", "figma", "Notes"], "turning it off keeps the exclusions");
  assert.equal(events.at(-1), "capture.disable");

  await assert.rejects(accounts.setCapturePolicy("acme", { enabled: "yes" }), /true or false/);
  await assert.rejects(accounts.setCapturePolicy("acme", { enabled: true, excludedApps: "Figma" }), /must be a list/);
  await assert.rejects(accounts.setCapturePolicy("missing", { enabled: true }), /not found/);
});

test("nobody is captured until they acknowledge the notice, and pausing stops it again", async () => {
  const { accounts, businesses, members } = await setup();
  await accounts.setCapturePolicy("acme", { enabled: true });
  const business = businesses.get("acme")?.capture;
  assert.ok(business);
  const now = new Date("2026-10-13T09:00:00Z");

  const before = members.get("acme__sam")?.capture ?? { acknowledgedNoticeVersion: null };
  assert.deepEqual(evaluateCapture({ business, person: before, appName: "Excel", now }), {
    capture: false,
    reason: "notice-not-acknowledged",
  });

  const acknowledged = await accounts.acknowledgeCaptureNotice("acme", "acme__sam");
  assert.equal(acknowledged.acknowledgedNoticeVersion, CAPTURE_NOTICE_VERSION);
  assert.deepEqual(evaluateCapture({ business, person: acknowledged, appName: "Excel", now }), { capture: true });

  const paused = await accounts.setCapturePause("acme", "acme__sam", 30);
  assert.equal(paused.pausedUntil, "2026-10-13T09:30:00.000Z");
  assert.equal(paused.acknowledgedNoticeVersion, CAPTURE_NOTICE_VERSION, "pausing keeps the acknowledgement");
  assert.deepEqual(evaluateCapture({ business, person: paused, appName: "Excel", now }), { capture: false, reason: "paused" });

  const resumed = await accounts.setCapturePause("acme", "acme__sam", null);
  assert.equal(resumed.pausedUntil, null);
  assert.deepEqual(evaluateCapture({ business, person: resumed, appName: "Excel", now }), { capture: true });
});

test("pause length is bounded and settings never cross businesses or touch disabled members", async () => {
  const { accounts } = await setup();
  for (const bad of [0, -5, 24 * 60 + 1, Number.NaN, "30"]) {
    await assert.rejects(accounts.setCapturePause("acme", "acme__sam", bad), BusinessAccountsError, String(bad));
  }
  await accounts.createBusiness({ id: "other", name: "Other", platformCeilingUsdMonthly: 0 });
  await assert.rejects(accounts.acknowledgeCaptureNotice("other", "acme__sam"), /Member not found/);

  await accounts.setMemberDisabled({ businessId: "acme", memberId: "acme__sam", disabled: true, actorMemberId: "acme__owner" });
  await assert.rejects(accounts.setCapturePause("acme", "acme__sam", 10), /Member not found/);
});

test("a person keeps their own list of apps that are never captured", async () => {
  const { accounts } = await setup();
  const state = await accounts.setPersonExcludedApps("acme", "acme__sam", ["Notion Personal", "Notion Personal", "x".repeat(81)]);
  assert.deepEqual(state.excludedApps, ["Notion Personal"]);
  const business = { enabled: true, noticeVersion: 1, excludedApps: [] };
  const person = { acknowledgedNoticeVersion: 1, excludedApps: state.excludedApps };
  assert.deepEqual(
    evaluateCapture({ business, person, appName: "Notion Personal", now: new Date() }),
    { capture: false, reason: "excluded-app" }
  );
});

test("after a notice change, a business that enabled capture earlier still needs everyone to re-acknowledge", async () => {
  const { accounts, businesses } = await setup();
  await accounts.setCapturePolicy("acme", { enabled: true });
  const stored = businesses.get("acme");
  assert.ok(stored?.capture);
  // Simulate a policy saved under an older notice.
  stored.capture = { ...stored.capture, noticeVersion: 1 };

  const effective = withCurrentNotice(stored.capture);
  assert.equal(effective.noticeVersion, CAPTURE_NOTICE_VERSION);
  assert.deepEqual(
    evaluateCapture({ business: effective, person: { acknowledgedNoticeVersion: 1 }, appName: "Excel", now: new Date() }),
    { capture: false, reason: "notice-not-acknowledged" }
  );

  // Acknowledging records the current version, not the stale stored one.
  const acknowledged = await accounts.acknowledgeCaptureNotice("acme", "acme__sam");
  assert.equal(acknowledged.acknowledgedNoticeVersion, CAPTURE_NOTICE_VERSION);
  assert.equal(withCurrentNotice(undefined), undefined);
});
