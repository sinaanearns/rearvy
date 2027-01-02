import test from "node:test";
import assert from "node:assert/strict";
import { brief, motionRequest, motionRevision } from "./brief";
import { direct } from "./director";
import {
  storyboard,
  fitPromo,
  isSample,
  sameStoryboard,
  referenceMotif,
  shotTimes,
} from "./storyboard";

const shot = {
  visual: "type",
  title: "Hire smarter",
  rows: [],
  seconds: 4,
  accent: "#ffd100",
  background: "#101010",
};
const previous = storyboard.parse({ brand: "Rearvy", shots: [shot] });
test("sample playback requires explicit opt-in", () => {
  assert.ok(isSample("/motion sample three-moves silent 4s"));
  for (const prompt of [
    "/motion Rearvy Three Moves SaaS promo silent",
    "/motion sample three-moves silent 4s\nRevision: remove cube",
    "/motion sample three-moves use a graph",
  ])
    assert.ok(!isSample(prompt));
  assert.ok(motionRequest("Create a SaaS promo, don't use a puzzle"));
  assert.ok(!brief("/motion create a SaaS promo. Edit the title").edit);
  for (const prompt of [
    "Remove the cube",
    "Change the first scene",
    "Make it shorter",
    "Update the video",
  ])
    assert.ok(motionRevision(prompt));
  for (const prompt of [
    "Make a video",
    "Make it an email",
    "How do I edit the video?",
  ])
    assert.ok(!motionRevision(prompt));
});
test("reference labels have no mandatory order", () => {
  assert.deepEqual(
    [
      "the-offer.jpg",
      "audience-retention-v6 (1).jpg",
      "three-moves-v3 (2).jpg",
      "creative-block.jpg",
      "proof-of-concept-v6 (1).jpg",
      "other.jpg",
    ].map(referenceMotif),
    ["panels", "graph", "puzzle", "laptop", "ladder", undefined],
  );
  assert.deepEqual(
    shotTimes([...previous.shots, { ...previous.shots[0], seconds: 6 }]).map(
      (s) => [s.start, s.end],
    ),
    [
      [0, 0.4],
      [0.4, 1],
    ],
  );
  for (const visual of ["drawing", "panels", "flow", "graph", "invalid"])
    assert.ok(
      !storyboard.safeParse({ ...previous, shots: [{ ...shot, visual }] })
        .success,
    );
  assert.ok(
    sameStoryboard(previous, { ...previous, narration: "Different voiceover" }),
  );
  assert.ok(
    !sameStoryboard(
      previous,
      storyboard.parse({
        ...previous,
        shots: [{ ...shot, accent: "#009999" }],
      }),
    ),
  );
});
test("a short promo avoids repeated layouts and squeezed graph copy", () => {
  const board = storyboard.parse({
    brand: "",
    shots: [
      { ...shot, visual: "laptop", rows: ["Select"] },
      { ...shot, visual: "graph", rows: ["Everyone is available"] },
      { ...shot, visual: "laptop", rows: ["Send", "Confirm"] },
    ],
  });
  const fitted = fitPromo(board, "Make a scheduling app promo");
  assert.deepEqual(
    fitted.shots.map((s) => s.visual),
    ["laptop", "type", "panels"],
  );
  assert.deepEqual(
    fitted.shots.map((s) => s.rows),
    board.shots.map((s) => s.rows),
  );
  assert.equal(fitPromo(board, "Repeat the laptop scene"), board);
});

test("a fourth short list gets a new composition after three paired layouts", () => {
  const shots = ["laptop", "panels", "flow", "panels"].map(visual => ({
    ...shot, visual, rows: ["Invite", "Confirm"],
  }));
  const board = storyboard.parse({ brand: "", shots });
  const last = fitPromo(board, "Make a scheduling promo").shots[3];
  assert.equal(last.visual, "type");
  assert.deepEqual(last.rows, ["Invite · Confirm"]);
});

test("local planning retries an invented metric without cloud access", async (t) => {
  const env = process.env;
  t.after(() => {
    process.env = env;
  });
  process.env = {
    ...env,
    REARVY_MOTION_LOCAL_AI: "1",
    LOCAL_AI_BASE_URL: "http://127.0.0.1:11434/v1",
  };
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(String(url), "http://127.0.0.1:11434/api/chat");
    assert.match(
      JSON.parse(String(init.body)).messages[0].content,
      /violet ribbon/,
    );
    const title = ++calls === 1 ? "+15 hours saved" : "Meeting booked";
    return Response.json({
      message: {
        content: JSON.stringify({ ...previous, shots: [{ ...shot, title }] }),
      },
    });
  });
  const result = await direct({
    prompt: "Make a SaaS promo for a scheduling app.",
    frames: [],
    duration: 15,
    ratio: "16:9",
  });
  assert.ok("shots" in result && result.shots[0].title === "Meeting booked");
  assert.equal(calls, 2);
});
test("repeated video is retried and never silently returned", async (t) => {
  const saved = { ...process.env };
  t.after(() => {
    process.env = saved;
  });
  process.env.GROQ_API_KEY = "unit-test-only";
  process.env.REARVY_MOTION_LOCAL_AI = "0";
  process.env.LOCAL_AI_ONLY = "0";
  process.env.GROQ_ENABLED = "1";
  let calls = 0;
  const revised = {
    ...previous,
    shots: [{ ...shot, title: "Review invoices" }],
  };
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    const board = calls === 4 ? revised : { ...previous, narration: "other" };
    return Response.json({
      choices: [{ message: { content: JSON.stringify(board) } }],
    });
  });
  const input = {
    prompt:
      "/motion Rearvy Three Moves SaaS promo silent. Replace hiring with invoices",
    previous,
    frames: [],
    duration: 4,
    ratio: "16:9",
  };
  await assert.rejects(direct(input), /Unchanged storyboard/);
  assert.equal(calls, 2);
  const result = await direct(input);
  assert.ok("shots" in result && result.shots[0].title === "Review invoices");
  assert.equal(calls, 4);
});
