import assert from "node:assert/strict";
import test from "node:test";

import { MeetingCopilotEngine } from "./meeting-copilot-engine";
import { buildCopilotPrompt, normalizeCopilotRequest, parseCopilotCards, type CopilotCard } from "./meeting-copilot";

const turn = (order: number, text: string) => ({ order, speaker: "Speaker A", text, startMs: order * 1000 });

test("parses cards from fenced JSON and caps them at six", () => {
  const raw = [
    "```json",
    JSON.stringify({
      cards: [
        { kind: "pricing", title: "Offer 12% off", body: "50 seats at $40 is $2,000; 12% off is $1,760." },
        { kind: "fact_check", title: "Not true", body: "Godzilla did not kill Kong in the first film." },
        { kind: "answer", title: "Third", body: "kept" },
        ...Array.from({ length: 5 }, (_, index) => ({ kind: "suggestion", title: `Extra ${index}`, body: "dropped past six" })),
      ],
    }),
    "```",
  ].join("\n");
  const cards = parseCopilotCards(raw, 7, 1000);
  assert.equal(cards.length, 6);
  assert.equal(cards[0].kind, "pricing");
  assert.equal(cards[0].turnOrder, 7);
});

test("unusable model output becomes no cards", () => {
  for (const raw of ["", "nothing to add", "{\"cards\":\"x\"}", "{\"cards\":[{\"kind\":\"gossip\",\"title\":\"a\",\"body\":\"b\"}]}", "{bad json}"]) {
    assert.deepEqual(parseCopilotCards(raw, 0), []);
  }
});

test("the request keeps only the latest turns and treats the transcript as data", () => {
  const turns = Array.from({ length: 40 }, (_, index) => turn(index, `line ${index}`));
  const request = normalizeCopilotRequest({ turns, alreadyShown: ["Offer 12% off"] });
  assert.equal(request.turns.length, 24);
  assert.equal(request.turns.at(-1)?.order, 39);
  const prompt = buildCopilotPrompt({ ...request, businessNotes: ["Seat price is $40"] });
  assert.match(prompt, /<business_notes>\n- Seat price is \$40/);
  assert.match(prompt, /<already_shown>\n- Offer 12% off/);
});

function engineHarness(replies: CopilotCard[][]) {
  let clock = 1_000_000;
  const calls: number[] = [];
  const shown: CopilotCard[] = [];
  const engine = new MeetingCopilotEngine({
    settleMs: 10,
    minIntervalMs: 30,
    now: () => clock,
    fetchCards: async (turns) => {
      calls.push(turns.length);
      clock += 100;
      return replies.shift() ?? [];
    },
    onCards: (cards) => shown.push(...cards),
  });
  return { engine, calls, shown, tick: () => new Promise((resolve) => setTimeout(resolve, 80)) };
}

const card = (title: string): CopilotCard => ({ id: title, kind: "answer", title, body: "b", turnOrder: 0, createdAt: 0 });

test("checks once after the speaker pauses and shows each card once", async () => {
  const { engine, calls, shown, tick } = engineHarness([[card("Price")], [card("Price")]]);
  engine.push([turn(0, "so what would the price be")]);
  engine.push([turn(0, "so what would the price be for fifty seats")]);
  await tick();
  assert.equal(calls.length, 1);
  engine.push([turn(1, "and what about the discount for fifty seats")]);
  await tick();
  assert.equal(calls.length, 2);
  assert.equal(shown.length, 1, "the repeated card is not shown twice");
  engine.stop();
});

test("short filler and unchanged transcripts are not sent to the model", async () => {
  const { engine, calls, tick } = engineHarness([]);
  engine.push([turn(0, "okay yeah")]);
  await tick();
  assert.equal(calls.length, 0);
  engine.push([turn(0, "let us talk about the contract")]);
  await tick();
  engine.push([turn(0, "let us talk about the contract")]);
  await tick();
  assert.equal(calls.length, 1);
  engine.stop();
});

test("a failed check is skipped without throwing", async () => {
  const engine = new MeetingCopilotEngine({
    settleMs: 5,
    fetchCards: async () => {
      throw new Error("offline");
    },
    onCards: () => assert.fail("no cards expected"),
  });
  engine.push([turn(0, "this will fail to analyze")]);
  await new Promise((resolve) => setTimeout(resolve, 40));
  engine.stop();
});
