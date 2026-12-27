import assert from "node:assert/strict";
import test from "node:test";
import {
  buildGlimsAiFallbackReply,
  buildGlimsAiPrompt,
  buildGlimsRearvyHandoffPrompt,
  getGlimsAiCorsHeaders,
  glimsAiRequestSchema,
  isAllowedGlimsAiOrigin,
  parseGlimsCaptionResponse,
} from "./rearvy-ai-bridge";
import {
  GLIMS_OPEN_REARVY_CHAT_MESSAGE,
  GLIMS_SHARE_TO_REARVY_MESSAGE,
  buildGlimsEmbedSrc,
  isTrustedGlimsEmbedOrigin,
  parseGlimsEcosystemMessage,
} from "./ecosystem-events";

test("validates Glims AI chat and shared reel payloads", () => {
  const rejected = glimsAiRequestSchema.safeParse({ mode: "chat", message: "   " });
  assert.equal(rejected.success, false);

  const parsed = glimsAiRequestSchema.parse({
    sharedItem: {
      kind: "reel",
      id: "reel-42",
      title: "Morning espresso ritual",
      authorHandle: "sina",
      tags: ["coffee", "slowliving"],
      url: "https://rearvy.com/glims/post/reel-42",
    },
  });
  assert.equal(parsed.mode, "chat");
  const prompt = buildGlimsAiPrompt(parsed);
  assert.match(prompt, /Glims Reel/);
  assert.match(prompt, /@sina/);
  assert.match(prompt, /#coffee #slowliving/);

  const handoff = buildGlimsRearvyHandoffPrompt(parsed);
  assert.match(handoff, /Shared Glims reel "Morning espresso ritual" by @sina/);
  assert.match(handoff, /https:\/\/rearvy\.com\/glims\/post\/reel-42/);
});

test("allows Rearvy, Glims hosting, mobile originless, and dev localhost origins while blocking untrusted sites", () => {
  assert.equal(isAllowedGlimsAiOrigin("", "https://rearvy.com", "", false), true);
  assert.equal(isAllowedGlimsAiOrigin("https://rearvy.com", "https://rearvy.com", "", false), true);
  assert.equal(isAllowedGlimsAiOrigin("https://glims-web-434bc.web.app", "https://rearvy.com", "", false), true);
  assert.equal(isAllowedGlimsAiOrigin("http://localhost:8081", "http://localhost:8081", "", true), true);
  assert.equal(isAllowedGlimsAiOrigin("https://evil.example.com", "https://rearvy.com", "", false), false);

  const cors = getGlimsAiCorsHeaders("https://glims-web-434bc.web.app", "https://rearvy.com", "", false);
  assert.equal(cors["Access-Control-Allow-Origin"], "https://glims-web-434bc.web.app");
});

test("parses caption JSON and hashtag fallbacks cleanly", () => {
  const fromJson = parseGlimsCaptionResponse('```json\n{"caption":"Quiet golden hour","tags":["#coast","calm"]}\n```');
  assert.deepEqual(fromJson, { caption: "Quiet golden hour", tags: ["coast", "calm"] });

  const fromText = parseGlimsCaptionResponse("Golden hour by the water #coast #slow");
  assert.deepEqual(fromText, { caption: "Golden hour by the water", tags: ["coast", "slow"] });
});

test("builds honest fallback replies and parses Glims ecosystem postMessages", () => {
  const reply = buildGlimsAiFallbackReply({
    mode: "chat",
    history: [],
    sharedItem: { kind: "reel", title: "Sunset skate" },
  });
  assert.match(reply, /"Sunset skate"/);

  const msg = parseGlimsEcosystemMessage({
    type: GLIMS_SHARE_TO_REARVY_MESSAGE,
    sharedItem: { kind: "reel", title: "Sunset skate", authorHandle: "alex" },
  });
  assert.equal(msg?.type, GLIMS_SHARE_TO_REARVY_MESSAGE);
  assert.match(msg?.prompt ?? "", /Sunset skate/);

  const openChat = parseGlimsEcosystemMessage({
    type: GLIMS_OPEN_REARVY_CHAT_MESSAGE,
    prompt: "Help me grow my Glims page",
  });
  assert.deepEqual(openChat, {
    type: GLIMS_OPEN_REARVY_CHAT_MESSAGE,
    prompt: "Help me grow my Glims page",
  });

  assert.equal(isTrustedGlimsEmbedOrigin("https://www.rearvy.com", "https://www.rearvy.com"), true);
  assert.equal(isTrustedGlimsEmbedOrigin("https://attacker.example", "https://www.rearvy.com"), false);
  assert.equal(buildGlimsEmbedSrc("reels", false), "/glims/reels?embed=rearvy");
  assert.equal(buildGlimsEmbedSrc("reels", true), "/glims/index.html?embed=rearvy&screen=reels");
});
