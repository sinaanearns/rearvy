import assert from "node:assert/strict";
import test from "node:test";
import {
  extractNotchCards,
  formatFileSize,
  getToolName,
  isActionableCard,
  replyNeedsMainChatReview,
  type NotchMessagePart,
} from "./notch-cards";

const composeOutput = {
  kind: "gmail-compose-review",
  ok: true,
  message: "Prepared.",
  accountName: "Work Gmail",
  selectedFrom: { email: "me@company.com", displayName: "Me", isPrimary: true, isDefault: true, replyToAddress: null },
  availableFrom: [{ email: "me@company.com" }, { email: "alias@company.com" }],
  draft: {
    to: ["david@company.com"],
    cc: [],
    bcc: [],
    subject: "Project update and Thursday sync",
    body: "Hi David,\n\nThe designs look great. Let's sync Thursday.\n\nBest",
    references: [],
  },
  defaultAction: "draft",
  capabilities: { canCreateDraft: true, canSend: true },
  reconnectRequired: false,
  warning: null,
};

test("getToolName reads static and dynamic tool parts", () => {
  assert.equal(getToolName({ type: "tool-prepareGmailMessage" }), "prepareGmailMessage");
  assert.equal(getToolName({ type: "dynamic-tool", toolName: "ext_thing" }), "ext_thing");
  assert.equal(getToolName({ type: "text" }), "");
});

test("a Gmail review becomes an email-compose card with the draft intact", () => {
  const cards = extractNotchCards([
    { type: "tool-prepareGmailMessage", toolCallId: "c1", state: "output-available", output: composeOutput },
  ]);
  assert.equal(cards.length, 1);
  const card = cards[0];
  assert.equal(card.kind, "email-compose");
  if (card.kind !== "email-compose") return;
  assert.equal(card.id, "c1");
  assert.deepEqual(card.to, ["david@company.com"]);
  assert.equal(card.subject, "Project update and Thursday sync");
  assert.match(card.body, /Let's sync Thursday/);
  assert.equal(card.fromEmail, "me@company.com");
  assert.deepEqual(card.availableFrom, ["me@company.com", "alias@company.com"]);
  assert.equal(card.canSend, true);
  assert.equal(isActionableCard(card), true);
});

test("a Gmail review that cannot compose is a warning with a fix, not a draft", () => {
  const [card] = extractNotchCards([
    {
      type: "tool-prepareGmailMessage",
      toolCallId: "c2",
      state: "output-available",
      output: { kind: "gmail-compose-review", ok: false, errorCode: "GMAIL_NOT_CONNECTED", message: "Connect Gmail first.", reconnectRequired: true },
    },
  ]);
  assert.equal(card.kind, "notice");
  if (card.kind !== "notice") return;
  assert.equal(card.tone, "warning");
  assert.equal(card.actionHref, "/settings?tab=accounts");
  assert.equal(isActionableCard(card), false);
});

test("a draft with no recipient is dropped rather than shown half-built", () => {
  const output = { ...composeOutput, draft: { ...composeOutput.draft, to: [] } };
  assert.deepEqual(
    extractNotchCards([{ type: "tool-prepareGmailMessage", toolCallId: "c3", state: "output-available", output }]),
    []
  );
});

test("a calendar event waiting for approval is pending and carries its approval id", () => {
  const [card] = extractNotchCards([
    {
      type: "tool-createCalendarEvent",
      toolCallId: "e1",
      state: "approval-requested",
      approval: { id: "ap1" },
      input: {
        summary: "Design review",
        startTime: "2026-10-08T14:00:00Z",
        endTime: "2026-10-08T14:30:00Z",
        attendees: ["david@company.com"],
        addMeetLink: true,
      },
    },
  ]);
  assert.equal(card.kind, "calendar-event");
  if (card.kind !== "calendar-event") return;
  assert.equal(card.status, "pending");
  assert.equal(card.approvalId, "ap1");
  assert.equal(card.title, "Design review");
  assert.equal(card.startIso, "2026-10-08T14:00:00.000Z");
  assert.deepEqual(card.attendees, ["david@company.com"]);
  assert.equal(card.meet, true);
  assert.equal(isActionableCard(card), true);
});

test("calendar card status follows the tool through approval, success, failure and denial", () => {
  const base: NotchMessagePart = {
    type: "tool-createCalendarEvent",
    toolCallId: "e2",
    input: { summary: "Sync", startTime: "2026-10-08T14:00:00Z", endTime: "2026-10-08T14:30:00Z" },
  };
  const statusOf = (part: NotchMessagePart) => {
    const [card] = extractNotchCards([part]);
    return card?.kind === "calendar-event" ? card.status : null;
  };
  assert.equal(statusOf({ ...base, state: "approval-responded", approval: { id: "a", approved: true } }), "working");
  assert.equal(statusOf({ ...base, state: "approval-responded", approval: { id: "a", approved: false } }), "declined");
  assert.equal(statusOf({ ...base, state: "output-denied" }), "declined");
  assert.equal(
    statusOf({ ...base, state: "output-available", output: { ok: true, htmlLink: "https://calendar.google.com/x" } }),
    "created"
  );
  assert.equal(statusOf({ ...base, state: "output-available", output: { ok: false, error: "nope" } }), "failed");
  assert.equal(statusOf({ ...base, state: "output-error", errorText: "boom" }), "failed");
  assert.equal(statusOf({ ...base, state: "input-streaming" }), null);
});

test("calendar links are kept only when they are https", () => {
  const [card] = extractNotchCards([
    {
      type: "tool-createCalendarEvent",
      toolCallId: "e3",
      state: "output-available",
      input: { summary: "Sync", startTime: "2026-10-08T14:00:00Z", endTime: "2026-10-08T14:30:00Z" },
      output: { ok: true, htmlLink: "javascript:alert(1)" },
    },
  ]);
  assert.equal(card.kind === "calendar-event" ? card.htmlLink : "x", null);
});

test("device, Drive and cloud searches become file lists", () => {
  const [device] = extractNotchCards([
    {
      type: "tool-findLocalFiles",
      toolCallId: "f1",
      state: "output-available",
      output: {
        ok: true,
        title: "2025 Tax Returns",
        total: 10,
        files: [
          { name: "2025 Form 1040 Return.pdf", path: "C:\\Users\\me\\Documents\\2025 Form 1040 Return.pdf", sizeBytes: 6246, modifiedAt: "2026-10-02T20:32:00Z" },
          { name: "W-2", path: "C:\\Users\\me\\Documents\\W-2", isDirectory: true },
        ],
      },
    },
  ]);
  assert.equal(device.kind, "file-list");
  if (device.kind !== "file-list") return;
  assert.equal(device.source, "device");
  assert.equal(device.title, "2025 Tax Returns");
  assert.equal(device.total, 10);
  assert.equal(device.items[1].folder, true);
  assert.equal(device.items[0].sizeBytes, 6246);

  const [drive] = extractNotchCards([
    {
      type: "tool-searchGoogleDrive",
      toolCallId: "f2",
      state: "output-available",
      output: { ok: true, files: [{ id: "1", name: "Deck", mimeType: "application/pdf", size: "2048", modifiedTime: "2026-10-01T10:00:00Z", webViewLink: "https://drive.google.com/file/d/1" }] },
    },
  ]);
  assert.equal(drive.kind === "file-list" ? drive.source : "", "drive");
  assert.equal(drive.kind === "file-list" ? drive.items[0].url : "", "https://drive.google.com/file/d/1");
  assert.equal(drive.kind === "file-list" ? drive.items[0].sizeBytes : 0, 2048);

  const [cloud] = extractNotchCards([
    {
      type: "tool-listCloudFiles",
      toolCallId: "f3",
      state: "output-available",
      output: { ok: true, files: [{ name: "reports/q3.pdf", sizeBytes: "512", updatedAt: "2026-09-30T00:00:00Z" }] },
    },
  ]);
  assert.equal(cloud.kind === "file-list" ? cloud.source : "", "cloud");
});

test("an empty or failed file search produces no card", () => {
  assert.deepEqual(
    extractNotchCards([{ type: "tool-findLocalFiles", toolCallId: "f4", state: "output-available", output: { ok: true, files: [] } }]),
    []
  );
  assert.deepEqual(
    extractNotchCards([{ type: "tool-findLocalFiles", toolCallId: "f5", state: "output-available", output: { ok: false, error: "x" } }]),
    []
  );
});

test("an unsafe drive link is dropped", () => {
  const [card] = extractNotchCards([
    {
      type: "tool-searchGoogleDrive",
      toolCallId: "f6",
      state: "output-available",
      output: { ok: true, files: [{ name: "x", webViewLink: "http://evil.example/x" }] },
    },
  ]);
  assert.equal(card.kind === "file-list" ? card.items[0].url : "x", null);
});

test("email searches become an email-list card and cap the rows", () => {
  const messages = Array.from({ length: 12 }, (_, index) => ({
    messageId: `m${index}`,
    threadId: `t${index}`,
    from: { display: "Maya Rao", email: "maya@example.com" },
    subject: `Deck v${index}`,
    snippet: "Here is the deck",
    receivedAt: "2026-10-01T09:00:00Z",
  }));
  const [card] = extractNotchCards([
    { type: "tool-searchGmailMessages", toolCallId: "g1", state: "output-available", output: { ok: true, totalMatches: 12, messages } },
  ]);
  assert.equal(card.kind, "email-list");
  if (card.kind !== "email-list") return;
  assert.equal(card.items.length, 8);
  assert.equal(card.total, 12);
  assert.equal(card.items[0].from, "Maya Rao");
});

test("only allow-listed tools get an inline approval card", () => {
  const [slack] = extractNotchCards([
    {
      type: "tool-sendSlackMessage",
      toolCallId: "s1",
      state: "approval-requested",
      approval: { id: "ap9" },
      input: { channel: "#team", text: "Deck is ready" },
    },
  ]);
  assert.equal(slack.kind, "approval");
  if (slack.kind !== "approval") return;
  assert.equal(slack.status, "pending");
  assert.deepEqual(slack.lines, ["Channel: #team", "Message: Deck is ready"]);
  assert.equal(isActionableCard(slack), true);

  assert.deepEqual(
    extractNotchCards([
      { type: "tool-runTerminalCommand", toolCallId: "s2", state: "approval-requested", approval: { id: "x" }, input: { command: "dir" } },
    ]),
    []
  );
});

test("a created reminder shows a confirmation card", () => {
  const [card] = extractNotchCards([
    {
      type: "tool-setReminder",
      toolCallId: "r1",
      state: "output-available",
      output: { ok: true, reminder: { id: "x", text: "Send Maya the deck", remindAt: "2026-10-04T09:00:00Z" } },
    },
  ]);
  assert.equal(card.kind, "reminder-set");
  if (card.kind !== "reminder-set") return;
  assert.equal(card.text, "Send Maya the deck");
});

test("control characters and oversized text are cleaned", () => {
  const [card] = extractNotchCards([
    {
      type: "tool-searchGmailMessages",
      toolCallId: "g2",
      state: "output-available",
      output: {
        ok: true,
        messages: [{ messageId: "m1", from: { display: "A\u0000B" }, subject: "x".repeat(900), snippet: "" }],
      },
    },
  ]);
  if (card.kind !== "email-list") throw new Error("expected an email list");
  assert.equal(card.items[0].from, "AB");
  assert.ok(card.items[0].subject.length <= 200);
});

test("replyNeedsMainChatReview ignores tools the notch handles and flags the rest", () => {
  assert.equal(
    replyNeedsMainChatReview([
      { type: "tool-createCalendarEvent", state: "approval-requested", approval: { id: "a" } },
      { type: "tool-prepareGmailMessage", state: "output-available", output: composeOutput },
    ]),
    false
  );
  assert.equal(
    replyNeedsMainChatReview([{ type: "tool-runTerminalCommand", state: "approval-requested", approval: { id: "a" } }]),
    true
  );
  assert.equal(
    replyNeedsMainChatReview([{ type: "tool-x", state: "output-available", output: { requiresApproval: true } }]),
    true
  );
  assert.equal(replyNeedsMainChatReview([{ type: "text" }]), false);
});

test("formatFileSize matches a file manager", () => {
  assert.equal(formatFileSize(null), "");
  assert.equal(formatFileSize(512), "512 B");
  assert.equal(formatFileSize(5017), "4.9 KB");
  assert.equal(formatFileSize(1024 * 1024 * 3), "3.0 MB");
  assert.equal(formatFileSize(1024 ** 3 * 150), "150 GB");
});
