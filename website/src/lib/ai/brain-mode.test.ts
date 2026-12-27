import assert from "node:assert/strict";
import test from "node:test";

import { BRAIN_PRINCIPLES, isBrainMode } from "./brain-mode";
import { buildFreeTierWebResearchContext } from "./free-tier-web-research";
import { buildSystemPrompt } from "./system-prompt";

function withEnv<T>(value: string | undefined, run: () => Promise<T> | T) {
  const previous = process.env.REARVY_LEGACY_ROUTING;
  if (value === undefined) delete process.env.REARVY_LEGACY_ROUTING;
  else process.env.REARVY_LEGACY_ROUTING = value;
  const restore = () => {
    if (previous === undefined) delete process.env.REARVY_LEGACY_ROUTING;
    else process.env.REARVY_LEGACY_ROUTING = previous;
  };
  try {
    const result = run();
    return result instanceof Promise ? result.finally(restore) : (restore(), result);
  } catch (error) {
    restore();
    throw error;
  }
}

test("brain mode is on by default and only the legacy flag turns it off", () => {
  assert.equal(isBrainMode({}), true);
  assert.equal(isBrainMode({ REARVY_LEGACY_ROUTING: "0" }), true);
  assert.equal(isBrainMode({ REARVY_LEGACY_ROUTING: "1" }), false);
});

test("the principles are general: no site, app or task script is named", () => {
  assert.doesNotMatch(BRAIN_PRINCIPLES, /shopify|spotify|chatgpt|gmail|youtube|binance/i);
  assert.match(BRAIN_PRINCIPLES, /Never guess an unfamiliar name/);
  assert.match(BRAIN_PRINCIPLES, /at least two different approaches/);
  assert.match(BRAIN_PRINCIPLES, /Never invent/);
});

test("a vague research request like 'find me investors' is researched, not bounced with a question", async () => {
  const input = { userText: "find me investors" };
  await withEnv(undefined, async () => {
    assert.equal(await buildFreeTierWebResearchContext(input), null);
  });
  // The old behaviour, still reachable with the legacy flag, told the model to call no tools.
  await withEnv("1", async () => {
    const legacy = await buildFreeTierWebResearchContext(input);
    if (legacy) assert.match(legacy.systemAddition, /Do not call tools/);
  });
});

test("the system prompt no longer scripts 'ask for the exact service first'", () => {
  const prompt = buildSystemPrompt({
    context: {
      integrations: [], websites: [], memories: [],
      project: null, projectTemplateAddon: null,
    },
  });
  assert.doesNotMatch(prompt, /ask for the exact service or URL first/);
  assert.match(prompt, /search for it rather than guessing/);
});
