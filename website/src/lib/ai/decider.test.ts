import assert from "node:assert/strict";
import test from "node:test";
import { createDecider } from "./decider";
import { resolveAutoRouteOptions } from "./model-router";

const model = "perplexity-ai/pplx-decider-v1.3";
const original = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = original; });

function answer(choice: string, confidence: number) {
  return Response.json({
    answers: { route: { type: "choice", choice, confidence } },
    usage: { input_tokens: 50, output_tokens: 1 },
  });
}

test("decisions use the dedicated endpoint, bounded state and typed task criteria", async () => {
  let sent: Request | undefined;
  globalThis.fetch = async (url, init) => {
    sent = new Request(url, init);
    return answer("coding", 0.96);
  };
  const result = await createDecider()("x".repeat(4000), model, "test-key");
  assert.equal(sent?.url, "https://integrate.api.nvidia.com/v1/decisions");
  assert.equal(sent?.headers.get("Authorization"), "Bearer test-key");
  const request = await sent?.json();
  assert.equal(request.state.length, 2000);
  assert.equal(request.questions.route.type, "choice");
  assert.ok(request.questions.route.criteria.coding);
  assert.deepEqual(result, { task: "coding", usage: { inputTokens: 50, outputTokens: 1 } });
});

test("uncertain answers keep token usage but never override local routing", async () => {
  globalThis.fetch = async () => answer("workflow_reasoning", 0.4);
  assert.equal((await createDecider()("example", model, "key"))?.task, null);
});

test("unexpected tasks, timeouts, and degraded endpoints fall back with a cooldown", async () => {
  for (const failure of [
    () => answer("send_email", 1),
    () => { throw new Error("timeout"); },
    () => new Response(null, { status: 400 }),
  ]) {
    let calls = 0;
    globalThis.fetch = async () => { calls++; return failure(); };
    const decide = createDecider();
    assert.equal(await decide("example", model, "key"), null);
    assert.equal(await decide("example", model, "key"), null);
    assert.equal(calls, 1);
  }
});

test("auto chat routes an ambiguous request through Decider and bypasses explicit requests", async () => {
  const previous = process.env;
  process.env = { ...previous, AI_ROUTER_MODE: "decider", NVIDIA_API_KEY: "test",
    NVIDIA_DECIDER_MODEL: model, FREE_CLOUD_AI_ENABLED: "0", LOCAL_AI_ONLY: "0", LOCAL_AI_ENABLED: "0" };
  let calls = 0;
  globalThis.fetch = async () => { calls++; return answer("coding", 0.96); };
  try {
    const options = { autoRoute: true, routingUserId: "test", routingText: "Make this function run faster please" };
    const result = await resolveAutoRouteOptions(options);
    assert.equal(result.routing?.selectedTask, "coding");
    assert.equal(result.task, "coding");
    await resolveAutoRouteOptions({ ...options, providerId: "nvidia" });
    await resolveAutoRouteOptions({ ...options, hasImageInput: true });
    await resolveAutoRouteOptions({ ...options, task: "summary" });
    await resolveAutoRouteOptions({ ...options, excludeProviderIds: ["nvidia"] });
    assert.equal(calls, 1);
  } finally {
    process.env = previous;
  }
});
