import assert from "node:assert/strict";
import test from "node:test";
import { GROQ_FREE_MODEL, GROQ_VISION_MODEL, providerOutputBudget } from "./free-cloud.ts";
import {
  buildModelProviderConfigs,
  buildProviderOptionsForRoute,
  inferAIProviderTask,
  isOpenRouterFreeModel,
  ensureOpenRouterFreeModel,
  isProviderWideAIError,
  isRetryableAIError,
  ModelRuntimeHealthManager,
  NVIDIA_NEMOTRON_LIGHTNING_REASONING_MODEL,
  NVIDIA_NEMOTRON_OMNI_REASONING_MODEL,
  NVIDIA_NEMOTRON_SUPER_REASONING_MODEL,
  NVIDIA_NEMOTRON_ULTRA_REASONING_MODEL,
  NVIDIA_STEP_3_7_FLASH_MODEL,
  sanitizeFirestoreDocumentData,
  serializeAIUsageContext,
  selectModelRouteCandidate,
  type ModelProviderConfig,
} from "./model-router.ts";

test("free cloud profile selects Groq and never uses local or Mistral fallbacks", () => {
  const names = ["FREE_CLOUD_AI_ENABLED", "LOCAL_AI_ENABLED", "LOCAL_AI_ONLY", "GROQ_API_KEY", "NVIDIA_API_KEY", "OPENROUTER_API_KEY"];
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  try {
    process.env.FREE_CLOUD_AI_ENABLED = "1";
    process.env.LOCAL_AI_ENABLED = "1";
    process.env.LOCAL_AI_ONLY = "0";
    for (const name of ["GROQ_API_KEY", "NVIDIA_API_KEY", "OPENROUTER_API_KEY"]) process.env[name] = "test-only-key";
    const providers = buildModelProviderConfigs({ settings: { providerModels: { groq: "paid-model", openrouter: "paid-model" } } });
    assert.deepEqual(providers.map(p => p.id), ["groq", "nvidia", "openrouter"]);
    assert.equal(selectModelRouteCandidate(providers).providerModel, GROQ_FREE_MODEL);
    assert.equal(selectModelRouteCandidate(providers, { task: "deep_business_reasoning", routingMode: "quality" }).providerModel, NVIDIA_NEMOTRON_ULTRA_REASONING_MODEL);
    assert.equal(selectModelRouteCandidate(providers, { hasImageInput: true }).provider?.id, "nvidia");
    const desktop = buildModelProviderConfigs({ isDesktopApp: true });
    assert.equal(selectModelRouteCandidate(providers, {
      hasImageInput: true, excludeProviderIds: ["nvidia"],
    }).providerModel, GROQ_VISION_MODEL);
    const vision = selectModelRouteCandidate(desktop, { hasImageInput: true, task: "screen_analysis" });
    assert.equal(vision.providerModel, GROQ_VISION_MODEL);
    assert.equal(buildProviderOptionsForRoute({ providerId: "groq", providerModel: GROQ_VISION_MODEL }), undefined);
    assert.equal(selectModelRouteCandidate(desktop, {hasImageInput: true, excludeProviderIds: ["groq"]}).provider?.id, "nvidia");
    const fallback = selectModelRouteCandidate(providers, { excludeProviderIds: ["groq"] });
    assert.equal(fallback.provider?.id, "nvidia");
    assert.equal(selectModelRouteCandidate(providers, { excludeProviderIds: ["groq", "nvidia", "openrouter"] }).provider, null);
    assert.equal(selectModelRouteCandidate(providers, { providerId: "groq", requestedProviderModel: "paid-model" }).provider, null);
    assert.equal(providerOutputBudget("groq", 8192), 512);
    assert.equal(providerOutputBudget("groq", 100), 100);
    assert.equal(providerOutputBudget("nvidia", 8192), 8192);
    assert.equal(isRetryableAIError({ statusCode: 413, message: "Request too large" }), true);
    assert.deepEqual(buildProviderOptionsForRoute({ providerId: "groq", providerModel: GROQ_FREE_MODEL }), {
      groq: { reasoningEffort: "low", reasoning_format: "hidden" },
    });
    process.env.LOCAL_AI_ONLY = "1";
    assert.deepEqual(buildModelProviderConfigs().map(p => p.id), ["ollama"]);
  } finally {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
});

test("local-only routing stays local for reasoning, vision, and failures", () => {
  const names = ["LOCAL_AI_ENABLED", "LOCAL_AI_ONLY", "LOCAL_AI_MODEL", "LOCAL_AI_VISION_MODEL", "LOCAL_AI_BASE_URL"];
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  try {
    process.env.LOCAL_AI_ENABLED = "1";
    process.env.LOCAL_AI_ONLY = "1";
    process.env.LOCAL_AI_MODEL = "qwen3.5:4b";
    process.env.LOCAL_AI_VISION_MODEL = "qwen3.5:4b";
    delete process.env.LOCAL_AI_BASE_URL;
    const providers = buildModelProviderConfigs({ settings: { providerPriority: { nvidia: -100 } } });
    assert.deepEqual(providers.map(p => p.id), ["ollama"]);
    assert.equal(providers[0].includeUsage, true);
    assert.equal(selectModelRouteCandidate(providers, { routingMode: "quality", task: "deep_business_reasoning" }).provider?.id, "ollama");
    assert.equal(selectModelRouteCandidate(providers, { hasImageInput: true }).providerModel, "qwen3.5:4b");
    assert.equal(selectModelRouteCandidate(providers, { allowLocal: false }).provider, null);
    assert.equal(selectModelRouteCandidate(providers, { excludeProviderIds: ["ollama"] }).provider, null);
    assert.deepEqual(buildProviderOptionsForRoute({ providerId: "ollama", providerModel: "qwen3.5:4b", enableReasoning: false }), { ollama: { reasoningEffort: "none" } });
    process.env.LOCAL_AI_BASE_URL = "https://remote.example/v1";
    assert.equal(selectModelRouteCandidate(buildModelProviderConfigs()).provider, null);
  } finally {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
});

test("local inference is preferred when enabled but cloud selection remains available", () => {
  const providers = [provider("nvidia", { priority: 1 }), provider("ollama", { costTier: "local", priority: 100 })];
  assert.equal(selectModelRouteCandidate(providers, { routingMode: "quality" }).provider?.id, "ollama");
  assert.equal(selectModelRouteCandidate(providers, { allowLocal: false }).provider?.id, "nvidia");
});

test("serializes public API attribution without storing a credential", () => {
  assert.deepEqual(
    serializeAIUsageContext({
      source: "public_api",
      endpoint: "/api/v1/chat/completions",
      requestId: "request-123",
      apiKeyId: "key-document-id",
      anonymous: false,
    }),
    {
      source: "public_api",
      api_endpoint: "/api/v1/chat/completions",
      request_id: "request-123",
      api_key_id: "key-document-id",
      anonymous: false,
    }
  );
  assert.deepEqual(serializeAIUsageContext(undefined), {});
});

test("classifies chat stream provider failures for automatic fallback", () => {
  assert.equal(isRetryableAIError(new Error("Internal server error")), true);
  assert.equal(
    isRetryableAIError(new Error("Service temporarily overloaded")),
    true
  );
  assert.equal(
    isProviderWideAIError(new Error("Service temporarily overloaded")),
    true
  );
  assert.equal(isProviderWideAIError(new Error("Internal server error")), false);
  assert.equal(isProviderWideAIError(new Error("AI provider response headers timed out.")), true);
});

function provider(
  id: any,
  overrides: Partial<any> = {}
): any {
  return {
    id,
    name: id,
    baseUrl: `https://${id}.example.com/v1`,
    keyEnvVar: `${id.toUpperCase()}_API_KEY`,
    defaultModel: `${id}-text`,
    visionModel: id === "nvidia" ? `${id}-vision` : undefined,
    capabilities: ["chat", "json"],
    costTier: "free",
    configured: true,
    enabled: true,
    priority: 10,
    ...overrides,
  };
}

test("falls back to NVIDIA before lower-priority cloud providers", () => {
  const route = selectModelRouteCandidate([
    provider("nvidia", { priority: 20, costTier: "free" }),
    provider("together", { priority: 40, costTier: "low" }),
    provider("groq", { priority: 30, costTier: "low" }),
  ]);

  assert.equal(route.provider?.id, "nvidia");
});

test("quality routing mode prefers NVIDIA reasoning over faster free defaults", () => {
  const route = selectModelRouteCandidate(
    [
      provider("nvidia", {
        priority: 30,
        costTier: "free",
        taskModels: {
          deep_business_reasoning: NVIDIA_NEMOTRON_OMNI_REASONING_MODEL,
        },
      }),
      provider("groq", {
        priority: 40,
        costTier: "low",
        taskModels: {
          deep_business_reasoning: "llama-3-70b",
        },
      }),
    ],
    {
      task: "deep_business_reasoning",
      routingMode: "quality",
      maxCostTier: "premium",
    }
  );

  assert.equal(route.provider?.id, "nvidia");
  assert.equal(route.providerModel, NVIDIA_NEMOTRON_OMNI_REASONING_MODEL);
  assert.equal(route.decision.routingMode, "quality");
});

test("routes content creation requests to the writing specialist", () => {
  assert.equal(
    inferAIProviderTask({
      text: "write a LinkedIn post about my creator business",
    }),
    "content_creation"
  );
});

test("honors explicit NVIDIA provider requests", () => {
  const route = selectModelRouteCandidate(
    [
      provider("groq", { priority: 20, costTier: "low" }),
      provider("nvidia", { priority: 30, costTier: "free" }),
    ],
    {
      providerId: "nvidia",
      requestedProviderModel: "z-ai/glm-5.2",
    }
  );

  assert.equal(route.provider?.id, "nvidia");
  assert.equal(route.providerModel, "z-ai/glm-5.2");
});

test("treats model-specific NVIDIA keys as configured", () => {
  const previousNvidiaKey = process.env.NVIDIA_API_KEY;
  const previousDeepseekKey = process.env.NVIDIA_DEEPSEEK_API_KEY;
  const previousNemotronKey = process.env.NVIDIA_NEMOTRON_API_KEY;

  try {
    delete process.env.NVIDIA_API_KEY;
    delete process.env.NVIDIA_DEEPSEEK_API_KEY;
    process.env.NVIDIA_NEMOTRON_API_KEY = "test-key";

    const nvidia = buildModelProviderConfigs().find(
      (candidate) => candidate.id === "nvidia"
    );

    assert.equal(nvidia?.configured, true);
    assert.equal(nvidia?.enabled, true);
  } finally {
    if (previousNvidiaKey === undefined) {
      delete process.env.NVIDIA_API_KEY;
    } else {
      process.env.NVIDIA_API_KEY = previousNvidiaKey;
    }

    if (previousDeepseekKey === undefined) {
      delete process.env.NVIDIA_DEEPSEEK_API_KEY;
    } else {
      process.env.NVIDIA_DEEPSEEK_API_KEY = previousDeepseekKey;
    }

    if (previousNemotronKey === undefined) {
      delete process.env.NVIDIA_NEMOTRON_API_KEY;
    } else {
      process.env.NVIDIA_NEMOTRON_API_KEY = previousNemotronKey;
    }
  }
});

test("defaults each NVIDIA situation to its production specialist", () => {
  const envNames = [
    "NVIDIA_API_KEY",
    "NVIDIA_CHAT_MODEL",
    "NVIDIA_ROUTER_MODEL",
    "NVIDIA_JSON_MODEL",
    "NVIDIA_WORKFLOW_MODEL",
    "NVIDIA_REASONING_MODEL",
    "NVIDIA_RESEARCH_MODEL",
    "NVIDIA_VISION_MODEL",
  ] as const;
  const previous = Object.fromEntries(
    envNames.map((name) => [name, process.env[name]])
  );

  try {
    for (const name of envNames) {
      delete process.env[name];
    }
    process.env.NVIDIA_API_KEY = "test-key";

    const nvidia = buildModelProviderConfigs().find(
      (candidate) => candidate.id === "nvidia"
    );

    assert.equal(
      nvidia?.defaultModel,
      NVIDIA_NEMOTRON_LIGHTNING_REASONING_MODEL
    );
    assert.equal(
      nvidia?.taskModels?.route_selection,
      "qwen/qwen4-35b-a3b"
    );
    assert.equal(
      nvidia?.taskModels?.workflow_reasoning,
      "qwen/qwen4-35b-a3b"
    );
    assert.equal(
      nvidia?.taskModels?.deep_business_reasoning,
      NVIDIA_NEMOTRON_ULTRA_REASONING_MODEL
    );
    assert.equal(
      nvidia?.taskModels?.research_synthesis,
      NVIDIA_NEMOTRON_ULTRA_REASONING_MODEL
    );
    assert.equal(
      nvidia?.visionModel,
      NVIDIA_NEMOTRON_OMNI_REASONING_MODEL
    );
  } finally {
    for (const name of envNames) {
      const value = previous[name];
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
});

test("defaults NVIDIA structured routing to an active model, ignoring retired environment overrides", () => {
  const previousKey = process.env.NVIDIA_API_KEY;
  const previousRouterModel = process.env.NVIDIA_ROUTER_MODEL;
  const previousJsonModel = process.env.NVIDIA_JSON_MODEL;

  try {
    process.env.NVIDIA_API_KEY = "test-key";
    delete process.env.NVIDIA_ROUTER_MODEL;
    delete process.env.NVIDIA_JSON_MODEL;

    const nvidia = buildModelProviderConfigs().find(
      (candidate) => candidate.id === "nvidia"
    );

    assert.equal(
      nvidia?.taskModels?.route_selection,
      "qwen/qwen4-35b-a3b"
    );
    assert.equal(
      nvidia?.taskModels?.json_classification,
      "qwen/qwen4-35b-a3b"
    );
    process.env.NVIDIA_ROUTER_MODEL = NVIDIA_STEP_3_7_FLASH_MODEL;
    process.env.NVIDIA_JSON_MODEL = NVIDIA_STEP_3_7_FLASH_MODEL;
    const configured = buildModelProviderConfigs().find(candidate => candidate.id === "nvidia");
    assert.equal(configured?.taskModels?.route_selection, "qwen/qwen4-35b-a3b");
    assert.equal(configured?.taskModels?.json_classification, "qwen/qwen4-35b-a3b");
    assert.equal(configured?.taskModelCandidates?.chat_assistant?.includes(NVIDIA_STEP_3_7_FLASH_MODEL), false);
  } finally {
    if (previousKey === undefined) {
      delete process.env.NVIDIA_API_KEY;
    } else {
      process.env.NVIDIA_API_KEY = previousKey;
    }

    if (previousRouterModel === undefined) {
      delete process.env.NVIDIA_ROUTER_MODEL;
    } else {
      process.env.NVIDIA_ROUTER_MODEL = previousRouterModel;
    }

    if (previousJsonModel === undefined) {
      delete process.env.NVIDIA_JSON_MODEL;
    } else {
      process.env.NVIDIA_JSON_MODEL = previousJsonModel;
    }
  }
});

test("adds NVIDIA Nemotron thinking provider options only when enabled", () => {
  assert.deepEqual(
    buildProviderOptionsForRoute({
      providerId: "nvidia",
      providerModel: NVIDIA_NEMOTRON_ULTRA_REASONING_MODEL,
      enableReasoning: true,
      reasoningBudget: 16384,
    }),
    {
      nvidia: {
        chat_template_kwargs: {
          enable_thinking: true,
        },
        reasoning_budget: 16384,
      },
    }
  );

  assert.deepEqual(
    buildProviderOptionsForRoute({
      providerId: "nvidia",
      providerModel: NVIDIA_NEMOTRON_OMNI_REASONING_MODEL,
      enableReasoning: true,
      reasoningBudget: 8192,
    }),
    {
      nvidia: {
        chat_template_kwargs: {
          enable_thinking: true,
        },
        reasoning_budget: 8192,
      },
    }
  );

  assert.equal(
    buildProviderOptionsForRoute({
      providerId: "nvidia",
      providerModel: NVIDIA_NEMOTRON_OMNI_REASONING_MODEL,
      enableReasoning: false,
    }),
    undefined
  );
});

test("turns NVIDIA Nemotron thinking off for latency-sensitive calls", () => {
  assert.deepEqual(
    buildProviderOptionsForRoute({
      providerId: "nvidia",
      providerModel: NVIDIA_NEMOTRON_SUPER_REASONING_MODEL,
      disableReasoning: true,
    }),
    {
      nvidia: {
        chat_template_kwargs: {
          enable_thinking: false,
        },
      },
    }
  );

  // An explicit request for reasoning wins over the latency preference.
  assert.deepEqual(
    buildProviderOptionsForRoute({
      providerId: "nvidia",
      providerModel: NVIDIA_NEMOTRON_LIGHTNING_REASONING_MODEL,
      enableReasoning: true,
      disableReasoning: true,
      reasoningBudget: 4096,
    }),
    {
      nvidia: {
        chat_template_kwargs: {
          enable_thinking: true,
        },
        reasoning_budget: 4096,
      },
    }
  );

  // Models without the Nemotron thinking switch keep their existing options.
  assert.equal(
    buildProviderOptionsForRoute({
      providerId: "openrouter",
      providerModel: "nvidia/nemotron-3.5-lightning:free",
      disableReasoning: true,
    }),
    undefined
  );
  assert.deepEqual(
    buildProviderOptionsForRoute({
      providerId: "nvidia",
      providerModel: "deepseek-ai/deepseek-v4-pro",
      disableReasoning: true,
    }),
    {
      nvidia: {
        chat_template_kwargs: {
          thinking: false,
        },
      },
    }
  );
});

test("adds NVIDIA DeepSeek non-thinking provider options", () => {
  assert.deepEqual(
    buildProviderOptionsForRoute({
      providerId: "nvidia",
      providerModel: "deepseek-ai/deepseek-v4-pro",
    }),
    {
      nvidia: {
        chat_template_kwargs: {
          thinking: false,
        },
      },
    }
  );
});

test("routes JSON classification only to JSON-capable providers", () => {
  const route = selectModelRouteCandidate(
    [
      provider("together", {
        priority: 20,
        capabilities: ["chat"],
      }),
      provider("nvidia", {
        priority: 30,
        capabilities: ["chat", "json"],
      }),
    ],
    { task: "json_classification" }
  );

  assert.equal(route.provider?.id, "nvidia");
  assert.deepEqual(route.decision.requiredCapabilities, ["chat", "json"]);
});

test("does not use premium providers unless premium is allowed", () => {
  const route = selectModelRouteCandidate([
    provider("openai", { priority: 10, costTier: "premium" }),
    provider("groq", { priority: 40, costTier: "low" }),
  ]);

  assert.equal(route.provider, null);
  assert.equal(route.providerModel, null);

  const premiumRoute = selectModelRouteCandidate(
    [provider("openai", { priority: 10, costTier: "premium" })],
    { allowPremium: true, maxCostTier: "premium" }
  );

  assert.equal(premiumRoute.provider?.id, "openai");
});

test("skips unconfigured providers without throwing", () => {
  const route = selectModelRouteCandidate([
    provider("nvidia", { configured: false, enabled: false }),
  ]);

  assert.equal(route.provider, null);
  assert.equal(route.providerModel, null);
  assert.ok(route.decision.unavailableReason);
});

test("a generic upstream rejection only retries when model fallback is allowed", () => {
  const error = new Error("Provider returned error");
  assert.equal(isRetryableAIError(error, true), true);
  assert.equal(isRetryableAIError(error, false), false);
});

test("requires vision capability for image input", () => {
  const route = selectModelRouteCandidate(
    [
      provider("together", { priority: 10 }),
      provider("nvidia", {
        priority: 20,
        capabilities: ["chat", "vision", "json"],
      }),
    ],
    { hasImageInput: true, requestedProviderModel: "requested-nvidia-model" }
  );

  assert.equal(route.provider?.id, "nvidia");
  assert.equal(route.providerModel, "nvidia-vision");
});

test("routes software development requests to the coding specialist", () => {
  assert.equal(
    inferAIProviderTask({
      text: "Debug this TypeScript API endpoint and add unit tests",
    }),
    "coding"
  );
  assert.equal(
    inferAIProviderTask({ text: "Refactor this React component" }),
    "coding"
  );
  assert.equal(
    inferAIProviderTask({ text: "How should we react to declining revenue?" }),
    "analytics_explanation"
  );
  assert.equal(
    inferAIProviderTask({
      text: "Research this market and compare credible sources",
    }),
    "research_synthesis"
  );
  assert.equal(
    inferAIProviderTask({ text: "Write a YouTube script about AI agents" }),
    "content_creation"
  );
});

test("known deprecated models are skipped by Auto but remain manually selectable", () => {
  const nvidia = provider("nvidia", {
    taskModels: { route_selection: "z-ai/glm-5.2" },
    taskModelCandidates: {
      route_selection: ["z-ai/glm-5.2", NVIDIA_STEP_3_7_FLASH_MODEL, NVIDIA_NEMOTRON_LIGHTNING_REASONING_MODEL],
    },
  });

  const automatic = selectModelRouteCandidate([nvidia], {
    task: "route_selection",
  });
  assert.equal(automatic.providerModel, NVIDIA_NEMOTRON_LIGHTNING_REASONING_MODEL);

  const manual = selectModelRouteCandidate([nvidia], {
    providerId: "nvidia",
    requestedProviderModel: "z-ai/glm-5.2",
  });
  assert.equal(manual.providerModel, "z-ai/glm-5.2");
});

test("model health isolates one failed model and clears it after success", () => {
  const health = new ModelRuntimeHealthManager();
  health.markFailure(
    "nvidia",
    NVIDIA_NEMOTRON_SUPER_REASONING_MODEL,
    "timed out"
  );

  assert.deepEqual(health.getUnavailableModels(), {
    nvidia: [NVIDIA_NEMOTRON_SUPER_REASONING_MODEL],
  });

  health.markSuccess("nvidia", NVIDIA_NEMOTRON_SUPER_REASONING_MODEL, 120);
  assert.deepEqual(health.getUnavailableModels(), {});
});

test("requires structured vision capability for screen analysis", () => {
  const route = selectModelRouteCandidate(
    [
      provider("together", {
        priority: 10,
        capabilities: ["chat", "vision"],
      }),
      provider("nvidia", {
        priority: 20,
        capabilities: ["chat", "vision", "json"],
      }),
    ],
    { task: "screen_analysis" }
  );

  assert.equal(route.provider?.id, "nvidia");
  assert.deepEqual(route.decision.requiredCapabilities, ["chat", "vision", "json"]);
});

test("removes nested undefined fields from Firestore telemetry data", () => {
  const sanitized = sanitizeFirestoreDocumentData({
    usage: {
      inputTokenDetails: {
        cacheReadTokens: 10,
        cacheWriteTokens: undefined,
      },
    },
    route: {
      fallbacksTried: [undefined, "nvidia"],
    },
  });

  assert.deepEqual(sanitized, {
    usage: {
      inputTokenDetails: {
        cacheReadTokens: 10,
      },
    },
    route: {
      fallbacksTried: [null, "nvidia"],
    },
  });
});

test("prioritizes NVIDIA over Mistral for route selection", () => {
  const route = selectModelRouteCandidate(
    [
      provider("nvidia", { priority: 20 }),
      provider("mistral", { priority: 40 }),
    ],
    { task: "route_selection" }
  );

  assert.equal(route.provider?.id, "nvidia");
});

test("strictly identifies and enforces OpenRouter free models", () => {
  assert.equal(isOpenRouterFreeModel("openrouter/free"), true);
  assert.equal(
    isOpenRouterFreeModel("nvidia/nemotron-3.5-lightning:free"),
    true
  );
  assert.equal(
    isOpenRouterFreeModel("google/gemma-4-31b-it:free"),
    true
  );
  assert.equal(isOpenRouterFreeModel("openai/gpt-4o"), false);
  assert.equal(isOpenRouterFreeModel("anthropic/claude-3.5-sonnet"), false);
  assert.equal(isOpenRouterFreeModel("nvidia/nemotron-3.5-lightning"), false);

  assert.equal(
    ensureOpenRouterFreeModel("nvidia/nemotron-3.5-lightning"),
    "nvidia/nemotron-3.5-lightning:free"
  );
  assert.equal(
    ensureOpenRouterFreeModel("nvidia/nemotron-3.5-lightning:free"),
    "nvidia/nemotron-3.5-lightning:free"
  );
  assert.equal(
    ensureOpenRouterFreeModel("openrouter/free"),
    "openrouter/free"
  );
  assert.equal(
    ensureOpenRouterFreeModel(""),
    "nvidia/nemotron-3.5-lightning:free"
  );
});

test("falls back to OpenRouter free tier when NVIDIA is excluded or unavailable", () => {
  const route = selectModelRouteCandidate(
    [
      provider("nvidia", { priority: 10, configured: false, enabled: false }),
      provider("openrouter", {
        priority: 25,
        costTier: "free",
        configured: true,
        enabled: true,
        defaultModel: "nvidia/nemotron-3.5-lightning:free",
        taskModels: {
          chat_assistant: "nvidia/nemotron-3.5-lightning:free",
        },
      }),
      provider("mistral", { priority: 80, configured: true, enabled: true }),
    ],
    { task: "chat_assistant" }
  );

  assert.equal(route.provider?.id, "openrouter");
  assert.equal(route.providerModel, "nvidia/nemotron-3.5-lightning:free");
});

test("NVIDIA ignores retired coding overrides and falls back to a tool-capable model", () => {
  const previous = process.env;
  try {
    process.env = { ...previous, NVIDIA_CODING_MODEL: "deepseek-ai/deepseek-v4-flash-0731",
      NVIDIA_API_KEY: "test", LOCAL_AI_ONLY: "0" };
    const providers = buildModelProviderConfigs();
    const request = { task: "coding", providerId: "nvidia", requiredCapabilities: ["tools"] } as const;
    const options = { ...request, requiredCapabilities: [...request.requiredCapabilities] };
    const primary = selectModelRouteCandidate(providers, options);
    assert.equal(primary.providerModel, "qwen/qwen4-35b-a3b");
    const fallback = selectModelRouteCandidate(providers, {
      ...options, excludeProviderModels: { nvidia: ["qwen/qwen4-35b-a3b"] },
    });
    assert.equal(fallback.providerModel, NVIDIA_NEMOTRON_LIGHTNING_REASONING_MODEL);
    assert.equal(isRetryableAIError({ statusCode: 403 }, true), true);
    assert.equal(isRetryableAIError({ statusCode: 403 }, false), false);
  } finally {
    process.env = previous;
  }
});
