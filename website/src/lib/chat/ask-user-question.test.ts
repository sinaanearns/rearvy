import test from "node:test";
import assert from "node:assert/strict";

import { normalizeAskUserOutput } from "../ai/tools/ask-user.ts";
import {
  buildAskUserChoiceResponse,
  buildAskUserResponse,
  buildTypedAskUserResponse,
  findPendingAskUserQuestion,
  matchAskUserChoice,
  readAskUserChoices,
} from "./ask-user-question.ts";

const RESPONDED_AT = new Date("2026-09-27T12:00:00.000Z");

const CRON_CHOICES = [
  { id: "daily", label: "Change to daily for Hobby" },
  { id: "hourly", label: "Keep hourly and upgrade to Pro" },
];

function assistantWithQuestion(part: Record<string, unknown>) {
  return {
    id: "assistant-1",
    role: "assistant",
    parts: [
      { type: "step-start" },
      { type: "text", text: "Vercel Hobby only runs this cron once a day." },
      {
        type: "tool-askUser",
        toolCallId: "ask-1",
        input: { prompt: "Daily or hourly?", choices: CRON_CHOICES },
        ...part,
      },
    ],
  };
}

test("findPendingAskUserQuestion returns the open question in the newest message", () => {
  const question = findPendingAskUserQuestion([
    { id: "user-1", role: "user", parts: [{ type: "text", text: "Deploy it" }] },
    assistantWithQuestion({ state: "input-available" }),
  ]);

  assert.deepEqual(question, { toolCallId: "ask-1", choices: CRON_CHOICES });
});

test("findPendingAskUserQuestion reads dynamic askUser parts restored from storage", () => {
  const question = findPendingAskUserQuestion([
    {
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolName: "askUser",
          toolCallId: "stored-1",
          state: "input-available",
          input: { prompt: "Which store?" },
        },
      ],
    },
  ]);

  assert.deepEqual(question, { toolCallId: "stored-1", choices: [] });
});

test("findPendingAskUserQuestion ignores streaming, answered, and superseded questions", () => {
  assert.equal(
    findPendingAskUserQuestion([assistantWithQuestion({ state: "input-streaming" })]),
    null
  );
  assert.equal(
    findPendingAskUserQuestion([
      assistantWithQuestion({
        state: "output-available",
        output: { status: "answered", choice: "daily" },
      }),
    ]),
    null
  );
  assert.equal(
    findPendingAskUserQuestion([
      assistantWithQuestion({ state: "input-available" }),
      { role: "user", parts: [{ type: "text", text: "Show revenue instead" }] },
    ]),
    null
  );
  assert.equal(findPendingAskUserQuestion([]), null);
});

test("matchAskUserChoice accepts an option number, label, or id", () => {
  assert.equal(matchAskUserChoice("1", CRON_CHOICES)?.id, "daily");
  assert.equal(matchAskUserChoice(" 2. ", CRON_CHOICES)?.id, "hourly");
  assert.equal(
    matchAskUserChoice("change to DAILY for hobby!", CRON_CHOICES)?.id,
    "daily"
  );
  assert.equal(matchAskUserChoice("hourly", CRON_CHOICES)?.id, "hourly");
});

test("matchAskUserChoice leaves other replies as free-form answers", () => {
  assert.equal(matchAskUserChoice("3", CRON_CHOICES), null);
  assert.equal(matchAskUserChoice("0", CRON_CHOICES), null);
  assert.equal(matchAskUserChoice("daily, but only this week", CRON_CHOICES), null);
  assert.equal(matchAskUserChoice("   ", CRON_CHOICES), null);
});

test("buildTypedAskUserResponse maps a typed option to the choice", () => {
  assert.deepEqual(buildTypedAskUserResponse("1", CRON_CHOICES, RESPONDED_AT), {
    status: "answered",
    answer: "Change to daily for Hobby",
    choice: "daily",
    respondedAt: RESPONDED_AT.toISOString(),
  });
});

test("buildTypedAskUserResponse sends anything else as the user's own answer", () => {
  assert.deepEqual(
    buildTypedAskUserResponse("Use the staging project", CRON_CHOICES, RESPONDED_AT),
    {
      status: "answered",
      answer: "Use the staging project",
      respondedAt: RESPONDED_AT.toISOString(),
    }
  );
});

test("buildAskUserChoiceResponse keeps a typed note next to the picked option", () => {
  const response = buildAskUserChoiceResponse(CRON_CHOICES[0], {
    note: "  only until the Pro upgrade ",
    attachments: [
      { name: "plan.png", contentType: "image/png", size: 10, kind: "image" },
    ],
    respondedAt: RESPONDED_AT,
  });

  assert.deepEqual(response, {
    status: "answered",
    answer: "only until the Pro upgrade",
    choice: "daily",
    attachments: [
      { name: "plan.png", contentType: "image/png", size: 10, kind: "image" },
    ],
    respondedAt: RESPONDED_AT.toISOString(),
  });
});

test("buildAskUserResponse omits blank fields", () => {
  assert.deepEqual(
    buildAskUserResponse({
      status: "skipped",
      answer: "  ",
      choice: "",
      attachments: [],
      respondedAt: RESPONDED_AT,
    }),
    { status: "skipped", respondedAt: RESPONDED_AT.toISOString() }
  );
});

test("replies built on the client pass the server askUser output schema", () => {
  const replies = [
    buildTypedAskUserResponse("2", CRON_CHOICES, RESPONDED_AT),
    buildTypedAskUserResponse("Something else", CRON_CHOICES, RESPONDED_AT),
    buildAskUserResponse({ status: "rejected", answer: "Too risky", respondedAt: RESPONDED_AT }),
  ];

  for (const reply of replies) {
    assert.deepEqual(normalizeAskUserOutput(reply), reply);
  }
});

test("readAskUserChoices normalizes strings and records and caps the list", () => {
  const choices = readAskUserChoices([
    " Daily ",
    { id: "hourly", label: " Hourly ", description: " Needs Pro " },
    { title: "Weekly" },
    { description: "no label" },
    null,
    "a",
    "b",
    "c",
    "d",
  ]);

  assert.deepEqual(choices.slice(0, 3), [
    { id: "Daily", label: "Daily" },
    { id: "hourly", label: "Hourly", description: "Needs Pro" },
    { id: "Weekly", label: "Weekly" },
  ]);
  assert.equal(choices.length, 6);
  assert.deepEqual(readAskUserChoices("not a list"), []);
});
