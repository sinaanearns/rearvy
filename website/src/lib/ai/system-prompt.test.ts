import assert from "node:assert/strict";
import test from "node:test";

import { APP_NAME } from "@/lib/utils/constants";
import {
  buildCustomInstructionsBlock,
  buildSystemPrompt,
  CUSTOM_INSTRUCTIONS_MAX_LENGTH,
  selectRelevantMemories,
  type LoadedSystemPromptContext,
} from "./system-prompt";

function makeContext(
  overrides: Partial<LoadedSystemPromptContext> = {}
): LoadedSystemPromptContext {
  return {
    integrations: [],
    websites: [],
    memories: [],
    project: null,
    projectTemplateAddon: null,
    ...overrides,
  };
}

test("private identity reaches every prompt mode and profile names alone never identify a shared chat sender", () => {
  for (const responseMode of ["fast", "deep", "compact"] as const) {
    const context = makeContext({profile:{full_name:"Profile Name"}});
    assert.doesNotMatch(buildSystemPrompt({context,responseMode}),/Profile Name/);
    const privatePrompt = buildSystemPrompt({context:{...context,personalName:"Priya"},responseMode});
    assert.match(privatePrompt,/signed-in user's name is "Priya"/);
  }
});

test("all chat modes learn volunteered context without requiring a profile interview", () => {
  for (const responseMode of ["fast", "deep", "compact"] as const) {
    const prompt = buildSystemPrompt({ context: makeContext(), responseMode });
    assert.match(prompt, /Learn personal and business context gradually/);
    assert.match(prompt, /without asking them to fill a profile/);
    assert.match(prompt, /use updateProfile with only the fields they named/);
    assert.match(prompt, /Treat corrections as the current truth/);
  }
});

test("every chat mode says it is powered by Rearvy", () => {
  for (const responseMode of ["fast", "deep", "compact"] as const) {
    const prompt = buildSystemPrompt({ context: makeContext(), responseMode });
    assert.match(prompt, new RegExp(`You are ${APP_NAME}, powered by ${APP_NAME}\\.`));
    assert.match(prompt, /Never say you are, or are built on, another company's model or assistant/);
  }
});

test("Maria's regular phone chat uses a text persona and keeps approvals", () => {
  for (const responseMode of ["fast", "deep", "compact"] as const) {
    const prompt = buildSystemPrompt({ context: makeContext(), responseMode, isMariaTextSurface: true });
    assert.match(prompt, /You are Maria, Rearvy's assistant\. Text naturally and warmly/);
    assert.match(prompt, /Maria, powered by Rearvy/);
    assert.match(prompt, /The app handles your introduction/);
    assert.match(prompt, /QUESTIONS GO IN A QUESTION CARD/);
    assert.doesNotMatch(prompt, /like a close partner on a live call/);
  }
});

test("Maria's text persona encourages familiarity grounded in available context", () => {
  const context = makeContext();
  assert.match(buildSystemPrompt({ context, isMariaTextSurface: true, mariaFamiliarity: "returning" }),
    /someone the user has already met/);
  assert.match(buildSystemPrompt({ context, isMariaTextSurface: true, mariaFamiliarity: "familiar" }),
    /prior details only when available and relevant/);
});

test("buildSystemPrompt normalizes stale business display names", () => {
  const prompt = buildSystemPrompt({
    context: makeContext({
      profile: {
        business_name: "  RARVILLE  ",
        business_type: "agency",
      },
    }),
  });

  assert.match(prompt, new RegExp(`AI business advisor for ${APP_NAME}\\.`));
  assert.doesNotMatch(prompt, /RARVILLE/);
});

test("buildSystemPrompt routes every question to the askUser card in every mode", () => {
  for (const responseMode of ["fast", "deep", "compact"] as const) {
    const prompt = buildSystemPrompt({ context: makeContext(), responseMode });

    assert.match(prompt, /QUESTIONS GO IN A QUESTION CARD/);
    assert.match(prompt, /call askUser instead of guessing or writing the question in your reply/);
    assert.match(prompt, /two to four short, distinct choices with the recommended one first/);
    assert.match(prompt, /ask one focused follow-up with askUser/);
    assert.doesNotMatch(prompt, /\$\{ASK_USER_QUESTION_RULES\}/);
  }
});

test("compact free-cloud prompts retain knowledge and safety while omitting unrelated playbooks", () => {
  const context = makeContext({
    memories: [{ content: "The user's brand is North Star." }],
    knowledge: ["Document source /knowledge/tenant-owned-doc: approved pricing."],
    project: { name: "Launch", description: "A tenant-scoped launch plan" },
    projectTemplateAddon: "Preserve project-specific requirements.",
  });
  const prompt = buildSystemPrompt({ context, responseMode: "compact", taskText: "What can you do?" });
  assert.match(prompt, /North Star/);
  assert.match(prompt, /tenant-owned-doc/);
  assert.match(prompt, /tenant-scoped launch plan/);
  assert.match(prompt, /Preserve project-specific requirements/);
  assert.match(prompt, /Financial commitments, billing changes, administrative deletions, outgoing email/);
  assert.match(prompt, /Never store raw passwords/);
  assert.doesNotMatch(prompt, /5-STAGE AUTONOMOUS/);
  assert.doesNotMatch(prompt, /ONE CALL PER VIDEO/);
  assert.ok(prompt.length < buildSystemPrompt({ context, responseMode: "deep" }).length * 0.6);
  const videoPrompt = buildSystemPrompt({ context, responseMode: "compact", taskText: "Make promo video clips in DaVinci Resolve" });
  assert.match(videoPrompt, /5-STAGE AUTONOMOUS/);
  assert.match(videoPrompt, /ONE CALL PER VIDEO/);
});

test("selectRelevantMemories recalls a lower-importance fact that matches the question", () => {
  const selected = selectRelevantMemories(
    [
      {
        id: "general",
        content: "The user prefers concise replies.",
        importance: 10,
        is_active: true,
        tags: ["preference"],
      },
      {
        id: "business",
        content: "Rearvy connects apps, websites, AI tools, and desktop software.",
        importance: 5,
        is_active: true,
        tags: ["business", "rearvy"],
      },
    ],
    "What does my Rearvy business connect?",
    1
  );

  assert.equal(selected[0]?.id, "business");
});

test("selectRelevantMemories excludes inactive and empty records", () => {
  const selected = selectRelevantMemories(
    [
      { id: "inactive", content: "Private old note", importance: 10, is_active: false },
      { id: "empty", content: "", importance: 10, is_active: true },
      { id: "active", content: "Sinaan uses DaVinci Resolve.", importance: 6, is_active: true },
    ],
    "Which video editor do I use?",
    5
  );

  assert.deepEqual(selected.map((memory) => memory.id), ["active"]);
});

test("custom instructions reach every response mode and are capped", () => {
  const context = makeContext({ profile: { custom_instructions: "Keep answers short. Reply in British English." } });
  for (const responseMode of ["deep", "fast", "compact"] as const) {
    const prompt = buildSystemPrompt({ context, responseMode });
    assert.match(prompt, /Keep answers short\. Reply in British English\./, responseMode);
  }

  const long = makeContext({ profile: { custom_instructions: "x".repeat(5000) } });
  assert.equal(buildCustomInstructionsBlock(long.profile).split("\n")[1].length, CUSTOM_INSTRUCTIONS_MAX_LENGTH);
});

test("blank custom instructions add nothing to the prompt", () => {
  assert.equal(buildCustomInstructionsBlock({ custom_instructions: "   " }), "");
  assert.equal(buildCustomInstructionsBlock(undefined), "");
  assert.doesNotMatch(buildSystemPrompt({ context: makeContext(), responseMode: "deep" }), /STANDING INSTRUCTIONS/);
});
