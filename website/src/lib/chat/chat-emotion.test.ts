import assert from "node:assert/strict";
import test from "node:test";

import {
  analyzeUserMood,
  buildEmotionSystemInstructions,
  formatReactionContextNote,
  inferFallbackReaction,
  normalizeChatReaction,
  ReactionTagStreamParser,
  resolveTurnReaction,
  stripLeadingReactionTag,
} from "./chat-emotion.ts";

test("normalizes reaction keys, canonical emojis, and variants", () => {
  assert.equal(normalizeChatReaction("ANGRY")?.emoji, "😡");
  assert.equal(normalizeChatReaction("❤️")?.key, "HEART");
  assert.equal(normalizeChatReaction("🤣")?.key, "LAUGH");
  assert.equal(normalizeChatReaction("🤬")?.key, "ANGRY");
  assert.equal(normalizeChatReaction("🙄")?.key, "EYE_ROLL");
  assert.equal(normalizeChatReaction("NONE"), null);
  assert.equal(normalizeChatReaction("unknown"), null);
});

test("detects hostile, hyped, down, playful, warm, and neutral moods accurately", () => {
  assert.equal(analyzeUserMood({ userText: "Shut up you useless idiot" }).mood, "hostile");
  assert.equal(analyzeUserMood({ userText: "WHAT THE HELL IS WRONG WITH YOU?!" }).mood, "hostile");
  assert.equal(analyzeUserMood({ userText: "Let's go!! I just closed the deal 🎉" }).mood, "happy_hyped");
  assert.equal(analyzeUserMood({ userText: "I'm exhausted and everything went wrong today" }).mood, "down_stressed");
  assert.equal(analyzeUserMood({ userText: "haha bruh you're wild 😂" }).mood, "playful_roast");
  assert.equal(analyzeUserMood({ userText: "QA Compute 81 minus 24" }).mood, "neutral_focused");
  assert.equal(
    analyzeUserMood({ userText: "How should I reply to an angry customer ticket?" }).mood,
    "neutral_focused"
  );
});

test("tracks mood recovery when a user cools down after hostility", () => {
  const analysis = analyzeUserMood({
    userText: "Sorry, my bad. Thanks for helping me.",
    recentMessages: [{ role: "user", text: "You are so stupid and useless" }],
  });
  assert.equal(analysis.mood, "warm_casual");
  assert.equal(analysis.moodShift, "cooled_down");

  const stressedRecovery = analyzeUserMood({
    userText: "Sorry, rough morning, just exhausted.",
    recentMessages: [{ role: "user", text: "You are so stupid and useless" }],
  });
  assert.equal(stressedRecovery.mood, "down_stressed");
  assert.equal(stressedRecovery.moodShift, "cooled_down");
});

test("stream parser extracts leading reaction tag across arbitrary chunk splits without leaking", () => {
  const parser = new ReactionTagStreamParser();
  assert.equal(parser.push("["), "");
  assert.equal(parser.push("[react:"), "");
  assert.equal(parser.push("😡"), "");
  assert.equal(parser.push("]] "), "");
  assert.equal(parser.push("Watch your tone."), "Watch your tone.");
  assert.equal(parser.flush(), "");
  assert.equal(parser.reaction?.emoji, "😡");
  assert.equal(parser.hadTag, true);

  const plainParser = new ReactionTagStreamParser();
  assert.equal(plainParser.push("57"), "57");
  assert.equal(plainParser.reaction, null);

  const jsonArrayParser = new ReactionTagStreamParser();
  assert.equal(jsonArrayParser.push("[1, 2, 3]"), "[1, 2, 3]");
  assert.equal(jsonArrayParser.reaction, null);

  const noneParser = new ReactionTagStreamParser();
  assert.equal(noneParser.push("[[react:NONE]] 57"), "57");
  assert.equal(noneParser.flush(), "");
  assert.equal(noneParser.explicitNone, true);
  assert.equal(noneParser.reaction, null);
});

test("resolveTurnReaction respects explicit tag, NONE, and emotional fallback", () => {
  const hostile = analyzeUserMood({ userText: "You suck, useless bot" });
  assert.deepEqual(
    resolveTurnReaction({
      rawAssistantText: "[[react:🙄]] Still did it faster than you.",
      userText: "You suck, useless bot",
      moodAnalysis: hostile,
    }),
    { cleanText: "Still did it faster than you.", userMessageReaction: "🙄" }
  );

  assert.deepEqual(
    resolveTurnReaction({
      rawAssistantText: "Did it anyway.",
      userText: "You suck, useless bot",
      moodAnalysis: hostile,
    }),
    { cleanText: "Did it anyway.", userMessageReaction: "😡" }
  );

  const neutral = analyzeUserMood({ userText: "QA Compute 81 minus 24" });
  assert.deepEqual(
    resolveTurnReaction({
      rawAssistantText: "[[react:NONE]] 57",
      userText: "QA Compute 81 minus 24",
      moodAnalysis: neutral,
    }),
    { cleanText: "57", userMessageReaction: null }
  );
  assert.equal(inferFallbackReaction("QA Compute 81 minus 24", neutral), null);
});

test("stripLeadingReactionTag cleans stored assistant replies and builds reaction prompt context", () => {
  const stripped = stripLeadingReactionTag("  [[react:🔥]] Let's go!!");
  assert.equal(stripped.reaction?.emoji, "🔥");
  assert.equal(stripped.text, "Let's go!!");

  const prompt = buildEmotionSystemInstructions({
    surface: "rearvy",
    includeReactionTag: true,
    moodAnalysis: analyzeUserMood({
      userText: "You're useless",
      recentMessages: [{ role: "assistant", userReaction: "👎" }],
    }),
  });
  assert.match(prompt, /EMOTIONAL & SITUATIONAL MIRRORING/);
  assert.match(prompt, /\[\[react:/);
  assert.match(prompt, /Recent user reactions in chat: 👎/);
  assert.equal(formatReactionContextNote("👍"), "\n[User reacted 👍 to this message]");
  assert.equal(formatReactionContextNote("invalid"), "");
});
