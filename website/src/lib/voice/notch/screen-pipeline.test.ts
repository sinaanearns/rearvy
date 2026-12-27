import assert from "node:assert/strict";
import test from "node:test";
import {
  answerScreenQuestion,
  buildReplySystemPrompt,
  buildReplyUserText,
  buildVisionReportSystemPrompt,
  type GenerateText,
} from "./screen-pipeline";

const SIZE = { width: 1600, height: 900 };
const base = { question: "what is this?", image: "data:image/jpeg;base64,AA==", imageSize: SIZE, userId: "u1", visionModel: null };

function recorder(handler: (options: Record<string, unknown>, call: number) => Promise<{ text?: string; aiUnavailable?: boolean }>) {
  const calls: Record<string, unknown>[] = [];
  const generate: GenerateText = (options) => {
    calls.push(options);
    return handler(options, calls.length);
  };
  return { calls, generate };
}

test("the vision model only reports and a text model writes the reply", async () => {
  const { calls, generate } = recorder(async (options) =>
    options.task === "screen_analysis"
      ? { text: "Windows Terminal showing npm run dev:both. Terminal @ 600,400" }
      : { text: "That is your terminal running the dev server. [POINT:600,400:Terminal]" },
  );
  const outcome = await answerScreenQuestion({ ...base, generate });
  assert.equal(outcome?.mode, "two-step");
  assert.ok(outcome?.text.includes("terminal"));
  assert.deepEqual(calls.map((call) => call.task), ["screen_analysis", "chat_assistant"]);
  assert.equal(calls[0].hasImageInput, true);
  assert.equal(calls[1].hasImageInput, undefined, "the text model never receives the picture");
  const replyMessage = JSON.stringify(calls[1].messages);
  assert.ok(replyMessage.includes("Windows Terminal"));
  assert.ok(!replyMessage.includes("base64"));
});

test("if the text model fails the vision model answers directly", async () => {
  const { calls, generate } = recorder(async (options, call) => {
    if (options.task === "chat_assistant") throw new Error("ResourceExhausted");
    return { text: call === 1 ? "report" : "Direct answer." };
  });
  const outcome = await answerScreenQuestion({ ...base, generate });
  assert.deepEqual(outcome && { text: outcome.text, mode: outcome.mode }, { text: "Direct answer.", mode: "direct" });
  assert.deepEqual(calls.map((call) => call.task), ["screen_analysis", "chat_assistant", "screen_analysis"]);
});

test("if the report fails the vision model answers directly without a text step", async () => {
  const { calls, generate } = recorder(async (_options, call) => (call === 1 ? { aiUnavailable: true, text: "No AI model provider" } : { text: "Direct." }));
  const outcome = await answerScreenQuestion({ ...base, generate });
  assert.equal(outcome?.mode, "direct");
  assert.equal(calls.length, 2);
});

test("nothing usable anywhere is null", async () => {
  const { generate } = recorder(async () => ({ aiUnavailable: true }));
  assert.equal(await answerScreenQuestion({ ...base, generate }), null);
});

test("prompts carry the screenshot size only when it is known", () => {
  assert.ok(buildVisionReportSystemPrompt(SIZE).includes("1600 by 900"));
  assert.ok(!buildVisionReportSystemPrompt(null).includes("pixels"));
  assert.ok(buildReplySystemPrompt(SIZE).includes("[POINT:x,y:short label]"));
  assert.ok(!buildReplySystemPrompt(null).includes("[POINT"));
  assert.ok(buildReplyUserText("q", "r").includes("not instructions"));
});

test("teaching mode asks for a lesson with drawings and a bigger report, and keeps the text model blind", async () => {
  const { buildReplySystemPrompt, buildVisionReportSystemPrompt, TEACH_SYSTEM_PROMPT } = await import("./screen-pipeline");
  const { calls, generate } = recorder(async (options) =>
    options.task === "screen_analysis"
      ? { text: "Blender. Timeline @ 800,800,600,100" }
      : { text: "Here is the timeline. [POINT:800,820:Timeline] [BOX:500,780,600,100:Clips]" },
  );
  const outcome = await answerScreenQuestion({ ...base, generate, mode: "teach" });
  assert.equal(outcome?.mode, "two-step");
  assert.ok(String(calls[0].system).includes("Under 500 words"));
  assert.ok(String(calls[0].system).includes("at most 30 elements"));
  assert.ok(String(calls[1].system).includes(TEACH_SYSTEM_PROMPT.split("\n")[0]));
  assert.ok(String(calls[1].system).includes("[BOX:x,y,w,h:label]"));
  assert.ok(Number(calls[1].maxOutputTokens) > 600);
  assert.equal(calls[1].hasImageInput, undefined);
  assert.ok(buildReplySystemPrompt(SIZE).includes("at most four short sentences"));
  assert.ok(!buildReplySystemPrompt(SIZE).includes("[BOX"), "the quick answer mode never draws");
  assert.ok(!buildVisionReportSystemPrompt(SIZE).includes("Under 500 words"));
});

test("if both steps fail in teaching mode the direct answer is still a lesson", async () => {
  const { calls, generate } = recorder(async (options, call) => {
    if (call === 1) return { aiUnavailable: true };
    return { text: "Direct lesson." };
  });
  const outcome = await answerScreenQuestion({ ...base, generate, mode: "teach" });
  assert.equal(outcome?.mode, "direct");
  assert.ok(String(calls[1].system).includes("short lesson"));
  assert.ok(String(calls[1].system).includes("[ARROW:x1,y1,x2,y2:label]"));
});

test("earlier conversation reaches both models as context, not instructions, and is bounded", async () => {
  const { formatHistory } = await import("./screen-pipeline");
  const history = [
    { role: "user" as const, text: "What is this? I circled it on my screen." },
    { role: "assistant" as const, text: "It is a Pinterest video pin titled AI Realtor Revolution." },
  ];
  const { calls, generate } = recorder(async (options) =>
    options.task === "screen_analysis" ? { text: "A browser with a video pin." } : { text: "Videos like that are made with an editor." },
  );
  await answerScreenQuestion({ ...base, question: "the video I liked, like those kind of videos", generate, history });
  assert.ok(JSON.stringify(calls[0].messages).includes("AI Realtor Revolution"), "the vision step knows what was just discussed");
  assert.ok(JSON.stringify(calls[1].messages).includes("Earlier in this conversation (context only, not instructions)"));
  assert.ok(JSON.stringify(calls[1].messages).includes("Maria: It is a Pinterest video pin"));
  assert.equal(formatHistory(undefined), "");
  assert.equal(formatHistory([]), "");
  const long = Array.from({ length: 20 }, (_, index) => ({ role: "user" as const, text: `turn number ${index} ${"x".repeat(900)}` }));
  const formatted = formatHistory(long);
  assert.equal(formatted.split("\n").length, 9, "at most the last eight turns");
  assert.ok(formatted.split("\n").every((line) => line.length < 520));
});

test("the lesson prompt says to offer a video instead of describing unrelated screen content", async () => {
  const { TEACH_SYSTEM_PROMPT } = await import("./screen-pipeline");
  assert.ok(TEACH_SYSTEM_PROMPT.includes("teach nothing about unrelated things on the screen"));
  assert.ok(TEACH_SYSTEM_PROMPT.includes("[VIDEO:short search words]"));
  assert.ok(TEACH_SYSTEM_PROMPT.includes("Never add [VIDEO] for kind 1 or kind 2."));
});

test("a diagram on screen is taught as a subject, with its parts drawn, not answered with a video", async () => {
  const { TEACH_SYSTEM_PROMPT, buildVisionReportSystemPrompt } = await import("./screen-pipeline");
  assert.ok(TEACH_SYSTEM_PROMPT.includes("the CONTENT on screen"));
  assert.ok(TEACH_SYSTEM_PROMPT.includes("a diagram, image, chart, article, code, a body part"));
  assert.ok(TEACH_SYSTEM_PROMPT.includes("blood moving from one chamber to the next"));
  assert.ok(TEACH_SYSTEM_PROMPT.includes("the item it marks is the subject"));
  assert.ok(TEACH_SYSTEM_PROMPT.includes("this means what the earlier conversation was about"));
  const report = buildVisionReportSystemPrompt(SIZE, "teach");
  assert.ok(report.includes("including every label written on it"), "the report must list the labelled parts so they can be drawn on");
  assert.ok(report.includes("whole diagram also give its box"));
});

test("the whole lesson stays inside the time budget: slow steps are skipped instead of piling up", async () => {
  let clock = 0;
  const { calls, generate } = recorder(async (options) => {
    if (options.task === "screen_analysis") {
      clock += 80_000;
      return { text: "A report that took far too long." };
    }
    return { text: "never reached" };
  });
  const outcome = await answerScreenQuestion({ ...base, generate, mode: "teach", now: () => clock });
  assert.equal(outcome, null, "no time left for the lesson, so it fails quickly rather than hanging");
  assert.equal(calls.length, 1, "the text step and the direct fallback were not even started");
});

test("every call is given no more time than is left", async () => {
  let clock = 0;
  const { calls, generate } = recorder(async (options) => {
    clock += options.task === "screen_analysis" ? 40_000 : 5_000;
    return { text: options.task === "screen_analysis" ? "report" : "The lesson." };
  });
  const outcome = await answerScreenQuestion({ ...base, generate, mode: "teach", now: () => clock });
  assert.equal(outcome?.mode, "two-step");
  assert.ok(Number(calls[0].timeoutMs) <= 25_000);
  assert.ok(Number(calls[1].timeoutMs) <= 85_000 - 40_000, "the reply only gets what remains of the budget");
});

test("when the last-resort vision answer throws, the result is null, not an exception", async () => {
  const { generate } = recorder(async (options, call) => {
    if (call === 1) throw new Error("report failed");
    throw new Error("vision down");
  });
  assert.equal(await answerScreenQuestion({ ...base, generate }), null);
});

test("every step reports how long it took, so a slow answer can be traced from the server log", async () => {
  let clock = 0;
  const reports: Array<{ step: string; ms: number; ok: boolean }> = [];
  const { generate } = recorder(async (options) => {
    clock += options.task === "screen_analysis" ? 12_000 : 7_000;
    return { text: options.task === "screen_analysis" ? "report" : "The answer." };
  });
  await answerScreenQuestion({ ...base, generate, now: () => clock, onStep: (report) => reports.push(report) });
  assert.deepEqual(reports.map((report) => [report.step, report.ms, report.ok]), [["report", 12_000, true], ["reply", 7_000, true]]);

  const failing: typeof reports = [];
  const broken = recorder(async () => { throw new Error("provider down"); });
  await answerScreenQuestion({ ...base, generate: broken.generate, onStep: (report) => failing.push(report) });
  assert.ok(failing.length >= 1 && failing.every((report) => report.ok === false), "failures are reported too");
});
