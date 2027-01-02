import { decideTask } from "./decider";
import { createHash } from "node:crypto";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import {
  generateText as aiGenerateText,
  generateObject as aiGenerateObject,
  streamText as aiStreamText,
  type LanguageModel,
} from "ai";
import type { ProviderOptions } from "@ai-sdk/provider-utils";
import { z } from "zod";
import { createServerLogger } from "@/lib/server-logger";
import { currentApiUsageMeter } from "@/lib/developer/api-usage-meter";
import { compactDiagnosticPayload, diagnosticExpiry } from "@/lib/storage-policy";
import { detectContentCreationIntent } from "./content-creation";
import { readLocalAIConfig } from "./local-ai";
import { GROQ_FREE_MODEL, GROQ_VISION_MODEL, isFreeCloudAIEnabled, providerOutputBudget } from "./free-cloud";
import { assertFreeCloudAllowance, recordFreeCloudUsage } from "../chat/free-cloud-gate";
import { createProviderFetch, createQuotaAwareProviderFetch } from "./provider-fetch";
import {
  MODEL_TASK_ROUTING_POLICY,
  NVIDIA_MODEL_IDS,
  getModelCatalogEntry,
  getTaskModelCandidates,
  type AIProviderTask,
} from "./model-catalog";

export type { AIProviderTask } from "./model-catalog";

const log = createServerLogger("ModelRouter");

export type ModelProviderId =
  | "ollama"
  | "groq"
  | "nvidia"
  | "mistral"
  | "openrouter";

export type ModelCostTier = "local" | "free" | "low" | "premium";

export type ModelRoutingMode = "fast" | "quality";

export type AutoRouteAnswerPriority = "speed" | "balanced" | "quality";

export type ModelProviderCapability =
  | "chat"
  | "vision"
  | "tools"
  | "embeddings"
  | "json";

export type ProviderHealthStatus =
  | "available"
  | "configured"
  | "unconfigured"
  | "unreachable"
  | "rate_limited";

export type ModelProviderHealth = {
  status: ProviderHealthStatus;
  checkedAt: string;
  latencyMs?: number;
  reason?: string;
  availableModels?: string[];
  rateLimitResetAt?: string | null;
  failureCount?: number;
  timeoutCount?: number;
};

export type ProviderFailureRecord = {
  providerId: ModelProviderId;
  providerModel: string | null;
  reason: string;
  retryable: boolean;
  scope?: "model" | "provider";
  statusCode?: number | null;
  failedAt: string;
};

export type ModelProviderConfig = {
  id: ModelProviderId;
  name: string;
  baseUrl: string;
  keyEnvVar: string;
  defaultModel: string;
  taskModels?: Partial<Record<AIProviderTask, string>>;
  taskModelCandidates?: Partial<Record<AIProviderTask, string[]>>;
  visionModel?: string;
  visionPriority?: number;
  visionModelCandidates?: string[];
  capabilities: ModelProviderCapability[];
  costTier: ModelCostTier;
  configured: boolean;
  enabled: boolean;
  priority: number;
  health?: ModelProviderHealth;
  includeUsage?: boolean;
  supportsStructuredOutputs?: boolean;
  supportsResponseCache?: boolean;
  attributionHeaders?: Record<string, string>;
};

export type ModelRouteDecision = {
  providerId: ModelProviderId | null;
  providerName: string | null;
  providerModel: string | null;
  costTier: ModelCostTier | null;
  baseUrl: string | null;
  reason: string;
  requestedModel: string | null;
  task: AIProviderTask;
  requiredCapabilities: ModelProviderCapability[];
  localPreferred: boolean;
  fallbacksTried: string[];
  fallbackFailures: ProviderFailureRecord[];
  unavailableReason: string | null;
  capabilities: ModelProviderCapability[];
  latencyMs?: number;
  usage?: Record<string, unknown> | null;
  cacheStatus?: "hit" | "miss" | "bypass";
  routingMode?: ModelRoutingMode;
  routing?: {
    providerId: ModelProviderId | null;
    providerModel: string | null;
    selectedTask: AIProviderTask;
    answerPriority: AutoRouteAnswerPriority;
    reason: string | null;
  } | null;
  selectedAt: string;
};

export type ModelRouteOptions = {
  providerId?: ModelProviderId | null;
  requestedProviderModel?: string | null;
  task?: AIProviderTask;
  hasImageInput?: boolean;
  allowLocal?: boolean;
  allowPremium?: boolean;
  maxCostTier?: ModelCostTier;
  requiredCapabilities?: ModelProviderCapability[];
  excludeProviderIds?: ModelProviderId[];
  excludeProviderModels?: Partial<Record<ModelProviderId, string[]>>;
  fallbackFailures?: ProviderFailureRecord[];
  routingMode?: ModelRoutingMode;
  routing?: ModelRouteDecision["routing"];
  now?: Date;
};

export type ResolveModelForChatOptions = {
  providerId?: ModelProviderId | null;
  requestedProviderModel?: string | null;
  task?: AIProviderTask;
  hasImageInput?: boolean;
  isDesktopApp?: boolean;
  allowPremium?: boolean;
  maxCostTier?: ModelCostTier;
  requiredCapabilities?: ModelProviderCapability[];
  /** Providers that must not serve this request (for example one that cannot fit its size). */
  excludeProviderIds?: ModelProviderId[];
  routingUserId?: string;
  autoRoute?: boolean;
  routingText?: string | null;
  routingMode?: ModelRoutingMode;
  routing?: ModelRouteDecision["routing"];
};

export type RoutedChatModel = {
  model: LanguageModel | null;
  decision: ModelRouteDecision;
  provider: ModelProviderConfig | null;
};

type AIProviderSettings = {
  enabledProviders?: Partial<Record<ModelProviderId, boolean>>;
  providerPriority?: Partial<Record<ModelProviderId, number>>;
  providerModels?: Partial<Record<ModelProviderId, string>>;
  taskModels?: Partial<Record<AIProviderTask, Partial<Record<ModelProviderId, string>>>>;
  allowPremium?: boolean;
  maxCostTier?: ModelCostTier;
  updatedAt?: string;
};

/** Attribution attached to provider-usage events for public API requests. */
export type AIUsageContext = {
  source: "public_api";
  endpoint: string;
  requestId: string;
  /** Firestore key document id, never the plaintext API credential. */
  apiKeyId: string | null;
  anonymous: boolean;
};

type CompletionBaseRequest = {
  providerId?: ModelProviderId | null;
  task?: AIProviderTask;
  system?: string;
  prompt?: string;
  messages?: unknown[];
  requestedProviderModel?: string | null;
  hasImageInput?: boolean;
  isDesktopApp?: boolean;
  allowPremium?: boolean;
  allowLocal?: boolean;
  maxCostTier?: ModelCostTier;
  routingMode?: ModelRoutingMode;
  userId?: string | null;
  projectId?: string | null;
  chatId?: string | null;
  cache?: boolean;
  timeoutMs?: number;
  maxOutputTokens?: number;
  temperature?: number;
  enableProviderReasoning?: boolean;
  /** Turns optional model thinking off for latency-sensitive calls. */
  disableProviderReasoning?: boolean;
  reasoningBudget?: number;
  usageContext?: AIUsageContext;
};

export type GenerateTextRequest = CompletionBaseRequest & {
  abortSignal?: AbortSignal;
  tools?: Record<string, unknown>;
  stopWhen?: unknown;
  prepareStep?: unknown;
};

export type AITextResult = {
  text: string;
  modelRoute: ModelRouteDecision;
  aiUnavailable?: boolean;
  /** The last step's token usage. Bill with `totalUsage` instead. */
  usage?: unknown;
  /** Token usage summed over every step of a multi-step (tool) generation. */
  totalUsage?: unknown;
  finishReason?: unknown;
  [key: string]: unknown;
};

export type StreamTextRequest = CompletionBaseRequest & {
  abortSignal?: AbortSignal;
  tools?: Record<string, unknown>;
  stopWhen?: unknown;
  prepareStep?: unknown;
  /**
   * Receives the route decision too, so a caller can bill the model that
   * served the stream without reading the returned object from a callback.
   */
  onFinish?: (event: unknown, modelRoute: ModelRouteDecision) => void | Promise<void>;
  onError?: (event: unknown) => void | Promise<void>;
};

export type GenerateObjectRequest<TSchema extends z.ZodTypeAny> =
  CompletionBaseRequest & {
    schema: TSchema;
  };

export type AIObjectResult<T> = {
  object: T;
  modelRoute: ModelRouteDecision;
  usage?: unknown;
  [key: string]: unknown;
};

export type AIStreamTextResult = {
  toTextStreamResponse: () => Response;
  toUIMessageStreamResponse: () => Response;
  /**
   * Drains the generation server-side so onFinish still runs when the client
   * disconnects mid-stream. Callers that bill against real usage need this.
   */
  consumeStream: (options?: { onError?: (error: unknown) => void }) => PromiseLike<void>;
  /** Every part of the generation (text, reasoning, tool-input deltas), for server-side draining. */
  fullStream: AsyncIterable<{
    type: string;
    text?: string;
    delta?: string;
    error?: unknown;
    finishReason?: unknown;
  }>;
  [key: string]: unknown;
};

function isAIStreamTextResult(value: unknown): value is AIStreamTextResult {
  if (!value || typeof value !== "object") {
    return false;
  }

  const result = value as {
    toTextStreamResponse?: unknown;
    toUIMessageStreamResponse?: unknown;
    consumeStream?: unknown;
  };

  return (
    typeof result.toTextStreamResponse === "function" &&
    typeof result.toUIMessageStreamResponse === "function" &&
    typeof result.consumeStream === "function"
  );
}

function ensureAIStreamTextResult(value: unknown): AIStreamTextResult {
  if (!isAIStreamTextResult(value)) {
    throw new Error("AI stream result is missing expected response helpers.");
  }

  return value;
}

const NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";
const ROUTER_SETTINGS_DOC_ID = "global";
const HEALTH_TTL_MS = 60_000;
const SETTINGS_TTL_MS = 30_000;
const PROMPT_CACHE_TTL_MS = 10 * 60_000;
const PROMPT_CACHE_MAX_ENTRIES = 128;
const NVIDIA_KIMI_K2_6_MODEL = NVIDIA_MODEL_IDS.kimiK2_6;
const NVIDIA_GLM_5_2_MODEL = NVIDIA_MODEL_IDS.glm5_2;
const NVIDIA_GLM_5_1_MODEL = NVIDIA_MODEL_IDS.glm5_1;
export const NVIDIA_STEP_3_7_FLASH_MODEL = NVIDIA_MODEL_IDS.step3_7Flash;
const NVIDIA_DEEPSEEK_V4_PRO_MODEL = NVIDIA_MODEL_IDS.deepSeekV4Pro;
const NVIDIA_LLAMA_VISION_MODEL = NVIDIA_MODEL_IDS.llama3_2Vision;
export const NVIDIA_NEMOTRON_OMNI_REASONING_MODEL =
  NVIDIA_MODEL_IDS.nemotronOmni;
export const NVIDIA_NEMOTRON_LIGHTNING_REASONING_MODEL =
  NVIDIA_MODEL_IDS.nemotronLightning;
export const NVIDIA_NEMOTRON_SUPER_REASONING_MODEL =
  NVIDIA_MODEL_IDS.nemotronSuper;
export const NVIDIA_NEMOTRON_ULTRA_REASONING_MODEL =
  NVIDIA_MODEL_IDS.nemotronUltra;
const NVIDIA_NEMOTRON_REASONING_MODELS = new Set<string>([
  NVIDIA_NEMOTRON_OMNI_REASONING_MODEL,
  NVIDIA_NEMOTRON_LIGHTNING_REASONING_MODEL,
  NVIDIA_NEMOTRON_SUPER_REASONING_MODEL,
  NVIDIA_NEMOTRON_ULTRA_REASONING_MODEL,
]);
const NVIDIA_MODEL_KEY_ENV_VARS: Record<string, string> = {
  [NVIDIA_KIMI_K2_6_MODEL]: "NVIDIA_KIMI_API_KEY",
  [NVIDIA_GLM_5_2_MODEL]: "NVIDIA_GLM_API_KEY",
  [NVIDIA_GLM_5_1_MODEL]: "NVIDIA_GLM_API_KEY",
  [NVIDIA_STEP_3_7_FLASH_MODEL]: "NVIDIA_STEP_API_KEY",
  [NVIDIA_DEEPSEEK_V4_PRO_MODEL]: "NVIDIA_DEEPSEEK_API_KEY",

  [NVIDIA_NEMOTRON_OMNI_REASONING_MODEL]: "NVIDIA_VISION_API_KEY",
  [NVIDIA_NEMOTRON_LIGHTNING_REASONING_MODEL]:
    "NVIDIA_NEMOTRON_LIGHTNING_API_KEY",
  [NVIDIA_NEMOTRON_SUPER_REASONING_MODEL]: "NVIDIA_NEMOTRON_SUPER_API_KEY",
  [NVIDIA_NEMOTRON_ULTRA_REASONING_MODEL]: "NVIDIA_NEMOTRON_ULTRA_API_KEY",
};
const NVIDIA_API_KEY_ENV_VARS = [
  "NVIDIA_API_KEY",
  "NVIDIA_NEMOTRON_API_KEY",
  "NVIDIA_NEMOTRON_OMNI_API_KEY",
  "NVIDIA_VISION_API_KEY",
  ...Object.values(NVIDIA_MODEL_KEY_ENV_VARS),
];

const AUTO_ROUTE_TASKS = [
  "chat_assistant",
  "summary",
  "email_draft",
  "analytics_explanation",
  "research_synthesis",
  "content_creation",
  "deep_business_reasoning",
  "workflow_reasoning",
  "coding",
  "screen_analysis",
] as const;

const AutoRouteDecisionSchema = z.object({
  task: z.enum(AUTO_ROUTE_TASKS),
  answerPriority: z.enum(["speed", "balanced", "quality"]).default("balanced"),
  reason: z.string().trim().max(240).optional().nullable(),
});

type AutoRouteDecision = z.infer<typeof AutoRouteDecisionSchema>;

const COST_RANK: Record<ModelCostTier, number> = {
  local: 0,
  free: 1,
  low: 2,
  premium: 3,
};

const TASK_DEFAULTS: Record<
  AIProviderTask,
  {
    requiredCapabilities: ModelProviderCapability[];
    maxCostTier: ModelCostTier;
    description: string;
  }
> = {
  chat_assistant: {
    requiredCapabilities: ["chat"],
    maxCostTier: "free",
    description: "General assistant chat should prefer free, fast models.",
  },
  summary: {
    requiredCapabilities: ["chat"],
    maxCostTier: "free",
    description: "Summaries should use cheap or free models.",
  },
  email_draft: {
    requiredCapabilities: ["chat"],
    maxCostTier: "free",
    description: "Email drafting should use lightweight models.",
  },
  memory_tagging: {
    requiredCapabilities: ["chat", "json"],
    maxCostTier: "free",
    description: "Memory tagging should prefer local/free JSON-capable models.",
  },
  analytics_explanation: {
    requiredCapabilities: ["chat"],
    maxCostTier: "low",
    description: "Analytics explanations can use medium models when configured.",
  },
  research_synthesis: {
    requiredCapabilities: ["chat"],
    maxCostTier: "premium",
    description:
      "Research synthesis should use a long-context, quality-focused reasoning model.",
  },
  content_creation: {
    requiredCapabilities: ["chat"],
    maxCostTier: "free",
    description:
      "Content drafting should use a fluent model without paying the deep-reasoning latency cost.",
  },
  deep_business_reasoning: {
    requiredCapabilities: ["chat"],
    maxCostTier: "premium",
    description: "Deep reasoning may use stronger configured providers.",
  },
  json_classification: {
    requiredCapabilities: ["chat", "json"],
    maxCostTier: "free",
    description: "Structured classification must use JSON-capable models.",
  },
  route_selection: {
    requiredCapabilities: ["chat", "json"],
    maxCostTier: "free",
    description: "Fast model routing should use cheap JSON-capable models.",
  },
  coding: {
    requiredCapabilities: ["chat"],
    maxCostTier: "free",
    description: "Software development and debugging.",
  },
  workflow_reasoning: {
    requiredCapabilities: ["chat", "json"],
    maxCostTier: "free",
    description: "Workflow planning should use structured free models first.",
  },
  screen_analysis: {
    requiredCapabilities: ["chat", "vision", "json"],
    maxCostTier: "free",
    description: "Screen analysis needs vision-capable models that can return structured results.",
  },
};

let settingsCache:
  | {
      loadedAt: number;
      settings: AIProviderSettings | null;
    }
  | null = null;

const promptCache = new Map<
  string,
  {
    expiresAt: number;
    value: unknown;
  }
>();

function readEnv(name: string) {
  return process.env[name]?.trim() || "";
}

function readPositiveIntegerEnv(name: string, fallback: number) {
  const parsed = Number.parseInt(readEnv(name), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function hasEnv(name: string) {
  return Boolean(readEnv(name));
}

function hasAnyNvidiaApiKey() {
  return NVIDIA_API_KEY_ENV_VARS.some((name) => hasEnv(name));
}

function normalizeBaseUrl(value: string, fallback: string) {
  const trimmed = value.trim();
  if (!trimmed) {
    return fallback;
  }

  return trimmed.replace(/\/+$/, "");
}

function normalizeProviderModel(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed && trimmed !== "auto" ? trimmed : null;
}

export function isOpenRouterFreeModel(modelId: string): boolean {
  const trimmed = modelId.trim().toLowerCase();
  return trimmed === "openrouter/free" || trimmed.endsWith(":free");
}

export function ensureOpenRouterFreeModel(modelId: string | null | undefined): string {
  const trimmed = modelId?.trim() || "";
  if (!trimmed) {
    return "nvidia/nemotron-3.5-lightning:free";
  }
  if (isOpenRouterFreeModel(trimmed)) {
    return trimmed;
  }
  return `${trimmed}:free`;
}

function costAtOrBelow(costTier: ModelCostTier, maxCostTier: ModelCostTier) {
  return COST_RANK[costTier] <= COST_RANK[maxCostTier];
}

function getTaskDefaults(task: AIProviderTask | undefined) {
  return TASK_DEFAULTS[task ?? "chat_assistant"];
}

function isRetiredNvidiaModel(id: string) {
  return id === "deepseek-ai/deepseek-v4-flash-0731" ||
    getModelCatalogEntry(id)?.selectionMode === "deprecated";
}

function getConfiguredNvidiaTaskModel(task: AIProviderTask) {
  const policy = MODEL_TASK_ROUTING_POLICY[task];
  const configured = readEnv(policy.envVar);
  return configured && !isRetiredNvidiaModel(configured)
    ? configured
    : getTaskModelCandidates(task)[0];
}

function buildNvidiaTaskModelCandidates() {
  return Object.fromEntries(
    Object.keys(MODEL_TASK_ROUTING_POLICY).map(task => [
      task,
      getTaskModelCandidates(task as AIProviderTask),
    ])
  ) as Partial<Record<AIProviderTask, string[]>>;
}

function getNvidiaApiKey(modelId?: string | null) {
  const trimmed = modelId?.trim() || "";
  let rawKey = "";

  if (trimmed.includes("ultra")) {
    rawKey =
      readEnv("NVIDIA_NEMOTRON_ULTRA_API_KEY") ||
      readEnv("NVIDIA_API_KEY") ||
      readEnv("NVIDIA_NEMOTRON_API_KEY");
  } else if (trimmed.includes("super")) {
    rawKey =
      readEnv("NVIDIA_NEMOTRON_SUPER_API_KEY") ||
      readEnv("NVIDIA_NEMOTRON_API_KEY");
  } else if (trimmed.includes("lightning") || trimmed.includes("3.5")) {
    rawKey =
      readEnv("NVIDIA_NEMOTRON_LIGHTNING_API_KEY") ||
      readEnv("NVIDIA_NEMOTRON_API_KEY");
  } else if (trimmed.includes("omni") || trimmed.includes("nano-omni")) {
    rawKey =
      readEnv("NVIDIA_VISION_API_KEY") ||
      readEnv("NVIDIA_NEMOTRON_OMNI_API_KEY") ||
      readEnv("NVIDIA_NEMOTRON_API_KEY");
  }

  if (!rawKey && trimmed) {
    const modelKeyEnvVar = NVIDIA_MODEL_KEY_ENV_VARS[trimmed];
    if (modelKeyEnvVar) {
      rawKey = readEnv(modelKeyEnvVar);
    }
  }

  rawKey = rawKey || readEnv("NVIDIA_API_KEY");
  return rawKey.replace(/^bearer\s+/i, "");
}

function getProviderApiKey(provider: ModelProviderConfig, modelId?: string | null) {
  if (provider.id === "ollama") return "ollama";
  if (provider.id === "nvidia") {
    return getNvidiaApiKey(modelId);
  }

  return readEnv(provider.keyEnvVar);
}

export function getProviderOptionsForModel(
  providerId: ModelProviderId | null | undefined,
  providerModel: string | null | undefined
): ProviderOptions | undefined {
  if (
    providerId === "nvidia" &&
    providerModel?.trim() === NVIDIA_DEEPSEEK_V4_PRO_MODEL
  ) {
    return {
      nvidia: {
        chat_template_kwargs: {
          thinking: false,
        },
      },
    };
  }

  return undefined;
}

function getProviderOptionsRecord(
  options: ProviderOptions | undefined,
  providerId: string
) {
  const value = options?.[providerId];
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function parseProviderSettings(value: unknown): AIProviderSettings | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  return {
    enabledProviders:
      record.enabledProviders && typeof record.enabledProviders === "object"
        ? (record.enabledProviders as AIProviderSettings["enabledProviders"])
        : undefined,
    providerPriority:
      record.providerPriority && typeof record.providerPriority === "object"
        ? (record.providerPriority as AIProviderSettings["providerPriority"])
        : undefined,
    providerModels:
      record.providerModels && typeof record.providerModels === "object"
        ? (record.providerModels as AIProviderSettings["providerModels"])
        : undefined,
    taskModels:
      record.taskModels && typeof record.taskModels === "object"
        ? (record.taskModels as AIProviderSettings["taskModels"])
        : undefined,
    allowPremium:
      typeof record.allowPremium === "boolean" ? record.allowPremium : undefined,
    maxCostTier:
      record.maxCostTier === "local" ||
      record.maxCostTier === "free" ||
      record.maxCostTier === "low" ||
      record.maxCostTier === "premium"
        ? record.maxCostTier
        : undefined,
    updatedAt:
      typeof record.updatedAt === "string"
        ? record.updatedAt
        : typeof record.updated_at === "string"
          ? record.updated_at
          : undefined,
  };
}

export async function loadAIProviderSettings(): Promise<AIProviderSettings | null> {
  if (readLocalAIConfig().only || isFreeCloudAIEnabled()) return null;
  if (settingsCache && Date.now() - settingsCache.loadedAt < SETTINGS_TTL_MS) {
    return settingsCache.settings;
  }

  try {
    const [{ adminDb }, { COLLECTIONS }] = await Promise.all([
      import("../firebase/admin"),
      import("../firebase/schema"),
    ]);
    const snapshot = await adminDb
      .collection(COLLECTIONS.AI_PROVIDER_SETTINGS)
      .doc(ROUTER_SETTINGS_DOC_ID)
      .get();
    const settings = parseProviderSettings(snapshot.data());
    settingsCache = { loadedAt: Date.now(), settings };
    return settings;
  } catch (error) {
    log.warn("AI provider settings unavailable; using env defaults.", error);
    settingsCache = { loadedAt: Date.now(), settings: null };
    return null;
  }
}

function applyProviderSettings(
  providers: ModelProviderConfig[],
  settings: AIProviderSettings | null | undefined
) {
  if (!settings) {
    return providers;
  }

  return providers.map((provider) => {
    const enabledOverride = settings.enabledProviders?.[provider.id];
    const priorityOverride = settings.providerPriority?.[provider.id];
    const modelOverride = settings.providerModels?.[provider.id]?.trim();
    const taskModelOverrides = Object.fromEntries(
      Object.entries(settings.taskModels ?? {}).flatMap(([task, providerModels]) => {
        const model = providerModels?.[provider.id]?.trim();
        return model ? [[task, model]] : [];
      })
    ) as Partial<Record<AIProviderTask, string>>;

    return {
      ...provider,
      enabled:
        typeof enabledOverride === "boolean"
          ? enabledOverride && provider.configured
          : provider.enabled,
      priority:
        typeof priorityOverride === "number" && Number.isFinite(priorityOverride)
          ? priorityOverride
          : provider.priority,
      defaultModel: modelOverride || provider.defaultModel,
      taskModels: {
        ...provider.taskModels,
        ...taskModelOverrides,
      },
    };
  });
}

export function buildModelProviderConfigs(
  options: {
    isDesktopApp?: boolean;
    providerHealth?: Partial<Record<ModelProviderId, ModelProviderHealth>>;
    settings?: AIProviderSettings | null;
  } = {}
): ModelProviderConfig[] {
  const local = readLocalAIConfig();
  const groqVision = options.isDesktopApp || isFreeCloudAIEnabled();
  const providers: ModelProviderConfig[] = [
    {
      id: "groq",
      name: "Groq free inference",
      baseUrl: "https://api.groq.com/openai/v1",
      keyEnvVar: "GROQ_API_KEY",
      defaultModel: GROQ_FREE_MODEL,
      ...(groqVision ? { visionModel: GROQ_VISION_MODEL, visionPriority: options.isDesktopApp ? 5 : 15 } : {}),
      capabilities: groqVision ? ["chat", "json", "tools", "vision"] : ["chat", "json", "tools"],
      costTier: "free",
      configured: hasEnv("GROQ_API_KEY"),
      enabled: hasEnv("GROQ_API_KEY") && (isFreeCloudAIEnabled() || readEnv("GROQ_ENABLED") === "1"),
      priority: 5,
      health: options.providerHealth?.groq,
      includeUsage: true,
      supportsStructuredOutputs: true,
    },
    {
      id: "nvidia",
      name: "NVIDIA free inference",
      baseUrl: NVIDIA_BASE_URL,
      keyEnvVar: "NVIDIA_API_KEY",
      defaultModel:
        getConfiguredNvidiaTaskModel("chat_assistant"),
      taskModels: {
        chat_assistant: getConfiguredNvidiaTaskModel("chat_assistant"),
        summary: getConfiguredNvidiaTaskModel("summary"),
        email_draft: getConfiguredNvidiaTaskModel("email_draft"),
        memory_tagging: getConfiguredNvidiaTaskModel("memory_tagging"),
        analytics_explanation: getConfiguredNvidiaTaskModel(
          "analytics_explanation"
        ),
        research_synthesis: getConfiguredNvidiaTaskModel("research_synthesis"),
        content_creation: getConfiguredNvidiaTaskModel("content_creation"),
        deep_business_reasoning: getConfiguredNvidiaTaskModel(
          "deep_business_reasoning"
        ),
        json_classification: getConfiguredNvidiaTaskModel(
          "json_classification"
        ),
        route_selection: getConfiguredNvidiaTaskModel("route_selection"),
        coding: getConfiguredNvidiaTaskModel("coding"),
        workflow_reasoning: getConfiguredNvidiaTaskModel("workflow_reasoning"),
        screen_analysis: getConfiguredNvidiaTaskModel("screen_analysis"),
      },
      taskModelCandidates: buildNvidiaTaskModelCandidates(),
      visionModel:
        getConfiguredNvidiaTaskModel("screen_analysis"),
      visionModelCandidates: getTaskModelCandidates("screen_analysis"),
      capabilities: ["chat", "vision", "json", "tools"],
      costTier: "free",
      configured: hasAnyNvidiaApiKey(),
      enabled: hasAnyNvidiaApiKey(),
      priority: 10,
      health: options.providerHealth?.nvidia,
      supportsStructuredOutputs: true,
    },
    {
      id: "mistral",
      name: "Mistral AI",
      baseUrl: readEnv("MISTRAL_BASE_URL") || "https://api.mistral.ai/v1",
      keyEnvVar: "MISTRAL_API_KEY",
      defaultModel: "mistral-small-latest",
      taskModels: {
        chat_assistant: "mistral-small-latest",
        summary: "mistral-small-latest",
        email_draft: "mistral-small-latest",
        memory_tagging: "mistral-small-latest",
        analytics_explanation: "mistral-small-latest",
        research_synthesis: "mistral-small-latest",
        content_creation: "mistral-small-latest",
        deep_business_reasoning: "mistral-small-latest",
        json_classification: "mistral-small-latest",
        route_selection: "mistral-small-latest",
        workflow_reasoning: "mistral-small-latest",
      },
      taskModelCandidates: Object.fromEntries(
        Object.keys(MODEL_TASK_ROUTING_POLICY).map((task) => [
          task,
          ["mistral-small-latest"],
        ])
      ) as Partial<Record<AIProviderTask, string[]>>,
      capabilities: ["chat", "json"],
      costTier: "free",
      configured: hasEnv("MISTRAL_API_KEY"),
      enabled: hasEnv("MISTRAL_API_KEY"),
      priority: 80,
      health: options.providerHealth?.mistral,
      supportsStructuredOutputs: true,
    },
    {
      id: "openrouter",
      name: "OpenRouter (Free Tier)",
      baseUrl: normalizeBaseUrl(
        readEnv("OPENROUTER_BASE_URL"),
        "https://openrouter.ai/api/v1"
      ),
      keyEnvVar: "OPENROUTER_API_KEY",
      defaultModel:
        ensureOpenRouterFreeModel(readEnv("OPENROUTER_MODEL")) ||
        "nvidia/nemotron-3.5-lightning:free",
      taskModels: {
        chat_assistant:
          ensureOpenRouterFreeModel(readEnv("OPENROUTER_MODEL")) ||
          "nvidia/nemotron-3.5-lightning:free",
        summary: "nvidia/nemotron-3.5-lightning:free",
        email_draft: "nvidia/nemotron-3.5-lightning:free",
        memory_tagging: "nvidia/nemotron-3.5-lightning:free",
        analytics_explanation: "nvidia/nemotron-3.5-lightning:free",
        research_synthesis: "nvidia/nemotron-3-ultra-550b-a55b:free",
        content_creation: "nvidia/nemotron-3.5-lightning:free",
        deep_business_reasoning: "nvidia/nemotron-3-ultra-550b-a55b:free",
        json_classification: "nvidia/nemotron-3.5-lightning:free",
        route_selection: "nvidia/nemotron-3.5-lightning:free",
        workflow_reasoning: "nvidia/nemotron-3-super-120b-a12b:free",
        screen_analysis: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
      },
      taskModelCandidates: {
        chat_assistant: [
          "nvidia/nemotron-3.5-lightning:free",
          "google/gemma-4-31b-it:free",
          "z-ai/glm-5.2:free",
          "openrouter/free",
        ],
        summary: [
          "nvidia/nemotron-3.5-lightning:free",
          "google/gemma-4-31b-it:free",
          "openrouter/free",
        ],
        email_draft: [
          "nvidia/nemotron-3.5-lightning:free",
          "openrouter/free",
        ],
        memory_tagging: [
          "nvidia/nemotron-3.5-lightning:free",
          "openrouter/free",
        ],
        analytics_explanation: [
          "nvidia/nemotron-3.5-lightning:free",
          "openrouter/free",
        ],
        research_synthesis: [
          "nvidia/nemotron-3-ultra-550b-a55b:free",
          "nvidia/nemotron-3-lightning:free",
          "openrouter/free",
        ],
        content_creation: [
          "nvidia/nemotron-3.5-lightning:free",
          "google/gemma-4-31b-it:free",
          "openrouter/free",
        ],
        deep_business_reasoning: [
          "nvidia/nemotron-3-ultra-550b-a55b:free",
          "nvidia/nemotron-3-super-120b-a12b:free",
          "openrouter/free",
        ],
        json_classification: [
          "nvidia/nemotron-3.5-lightning:free",
          "openrouter/free",
        ],
        route_selection: [
          "nvidia/nemotron-3.5-lightning:free",
          "openrouter/free",
        ],
        workflow_reasoning: [
          "nvidia/nemotron-3-super-120b-a12b:free",
          "nvidia/nemotron-3-ultra-550b-a55b:free",
          "openrouter/free",
        ],
        screen_analysis: [
          "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
        ],
      },
      visionModel: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
      visionModelCandidates: [
        "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
      ],
      capabilities: ["chat", "vision", "json"],
      costTier: "free",
      configured: hasEnv("OPENROUTER_API_KEY"),
      enabled: hasEnv("OPENROUTER_API_KEY"),
      priority: 25,
      health: options.providerHealth?.openrouter,
      supportsStructuredOutputs: true,
      attributionHeaders: {
        "HTTP-Referer": "https://rearvy.com",
        "X-Title": "Rearvy",
      },
    },
  ];

  if (local.enabled) {
    providers.unshift({
      id: "ollama",
      name: "Local AI (Ollama)",
      baseUrl: local.baseUrl,
      keyEnvVar: "",
      defaultModel: local.model,
      taskModels: Object.fromEntries(
        Object.keys(MODEL_TASK_ROUTING_POLICY).map((task) => [task, local.model])
      ),
      visionModel: local.visionModel,
      capabilities: ["chat", "json", "tools", ...(local.visionModel ? ["vision" as const] : [])],
      costTier: "local",
      configured: local.configured,
      enabled: local.configured,
      priority: 0,
      health: options.providerHealth?.ollama,
      includeUsage: true,
      supportsStructuredOutputs: true,
    });
  }

  // A local-only deployment must never leak prompts through a cloud fallback,
  // including when its local endpoint is unavailable or misconfigured.
  if (local.only) return providers.filter((provider) => provider.id === "ollama");
  // Ignore mutable admin model overrides in this opt-in free deployment mode.
  // Mistral's generic endpoint can bill; local inference cannot serve web visitors.
  if (isFreeCloudAIEnabled()) {
    return providers.filter(provider => ["groq", "nvidia", "openrouter"].includes(provider.id));
  }
  return applyProviderSettings(providers, options.settings);
}

function providerSupportsRequest(
  provider: ModelProviderConfig,
  options: ModelRouteOptions
) {
  if (!provider.enabled || !provider.configured) {
    return false;
  }

  if (provider.costTier === "local" && options.allowLocal === false) return false;

  if (
    provider.health?.status === "unreachable" ||
    provider.health?.status === "rate_limited"
  ) {
    return false;
  }

  if (
    provider.costTier === "premium" &&
    options.allowPremium !== true &&
    options.maxCostTier !== "premium"
  ) {
    return false;
  }

  const taskDefaults = getTaskDefaults(options.task);
  const maxCostTier = options.maxCostTier ?? taskDefaults.maxCostTier;
  if (!costAtOrBelow(provider.costTier, maxCostTier)) {
    return false;
  }

  const requiredCapabilities = [
    ...(options.requiredCapabilities ?? taskDefaults.requiredCapabilities),
  ];

  if (options.hasImageInput && !requiredCapabilities.includes("vision")) {
    requiredCapabilities.push("vision");
  }

  return requiredCapabilities.every((capability) =>
    provider.capabilities.includes(capability)
  );
}

function selectProviderModel(
  provider: ModelProviderConfig,
  options: ModelRouteOptions
): string | null {
  const requestedProviderModel = normalizeProviderModel(
    options.requestedProviderModel
  );
  const excludedModels = new Set(
    options.excludeProviderModels?.[provider.id] ?? []
  );
  const task = options.task ?? "chat_assistant";
  const candidates: Array<string | null | undefined> = [];

  if (options.hasImageInput && provider.visionModel) {
    candidates.push(provider.visionModel, ...(provider.visionModelCandidates ?? []));
  } else if (requestedProviderModel) {
    if (provider.id === "nvidia" || provider.id === "ollama") {
      candidates.push(requestedProviderModel);
    } else if (provider.id === "openrouter") {
      candidates.push(ensureOpenRouterFreeModel(requestedProviderModel));
    } else if (provider.id === "groq" && (requestedProviderModel === GROQ_FREE_MODEL || requestedProviderModel === GROQ_VISION_MODEL)) {
      candidates.push(requestedProviderModel);
    }
  } else {
    candidates.push(
      provider.taskModels?.[task],
      ...(provider.taskModelCandidates?.[task] ?? []),
      provider.defaultModel
    );
  }

  const seen = new Set<string>();
  for (const candidate of candidates) {
    const normalized = normalizeProviderModel(candidate);
    if (!normalized || seen.has(normalized)) {
      continue;
    }

    seen.add(normalized);
    if (
      !requestedProviderModel &&
      isRetiredNvidiaModel(normalized)
    ) {
      continue;
    }
    if (provider.id === "nvidia" && options.requiredCapabilities?.includes("tools") &&
        normalized !== NVIDIA_MODEL_IDS.qwen4 && normalized !== NVIDIA_MODEL_IDS.nemotronLightning) {
      continue;
    }
    if (!excludedModels.has(normalized)) {
      return normalized;
    }
  }

  return null;
}

/**
 * Every model `selectProviderModel` could return for a task, in the same
 * order, before health and per-request failures narrow the choice. Kept in
 * lockstep with that function: it sizes public API credit holds before the
 * route is known.
 */
function listProviderModelCandidates(
  provider: ModelProviderConfig,
  options: { task: AIProviderTask; hasImageInput?: boolean }
): string[] {
  const candidates: Array<string | null | undefined> =
    options.hasImageInput && provider.visionModel
      ? [provider.visionModel, ...(provider.visionModelCandidates ?? [])]
      : [
          provider.taskModels?.[options.task],
          ...(provider.taskModelCandidates?.[options.task] ?? []),
          provider.defaultModel,
        ];

  const seen = new Set<string>();
  const models: string[] = [];
  for (const candidate of candidates) {
    const normalized = normalizeProviderModel(candidate);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    if (isRetiredNvidiaModel(normalized)) continue;
    models.push(normalized);
  }
  return models;
}

/**
 * The provider models automatic routing may serve a task with, across every
 * enabled provider, including environment and admin-settings overrides.
 */
export async function listRoutableProviderModels(options: {
  task: AIProviderTask;
  hasImageInput?: boolean;
}): Promise<string[]> {
  const providers = await aiProviderRouter.getProviders();
  const models = providers
    .filter(
      (provider) =>
        provider.enabled &&
        (!options.hasImageInput || provider.capabilities.includes("vision"))
    )
    .flatMap((provider) => listProviderModelCandidates(provider, options));
  return [...new Set(models)];
}

function getProviderQualityScore(
  provider: ModelProviderConfig,
  options: ModelRouteOptions
) {
  const providerScore: Record<ModelProviderId, number> = {
    ollama: 80,
    groq: 95,
    nvidia: 85,
    mistral: 90,
    openrouter: 80,
  };
  let score = providerScore[provider.id] + COST_RANK[provider.costTier] * 8;
  const selectedModel = (
    selectProviderModel(provider, options) ?? provider.defaultModel
  ).toLowerCase();

  if (
    selectedModel.includes("gpt-oss-120b") ||
    selectedModel.includes("nemotron") ||
    selectedModel.includes("deepseek-v4") ||
    selectedModel.includes("glm-5.2") ||
    selectedModel.includes("glm-5.1")
  ) {
    score += 35;
  }

  if (
    (options.task === "deep_business_reasoning" ||
      options.task === "workflow_reasoning") &&
    (selectedModel.includes("nemotron") || selectedModel.includes("gpt-oss-120b"))
  ) {
    score += 30;
  }

  if (
    selectedModel.includes("instant") ||
    selectedModel.includes("flash") ||
    selectedModel.includes("3b") ||
    selectedModel.includes("8b")
  ) {
    score -= 15;
  }

  if (provider.health?.status === "available") {
    score += 5;
  }

  return score;
}

function compareRouteProviders(
  left: ModelProviderConfig,
  right: ModelProviderConfig,
  options: ModelRouteOptions
) {
  if (options.allowLocal !== false) {
    if (left.costTier === "local" && right.costTier !== "local") return -1;
    if (right.costTier === "local" && left.costTier !== "local") return 1;
  }
  // Keep web image requests on NVIDIA first. The desktop profile already
  // prioritizes Groq vision. Respect exclusions and provider health in both.
  if (options.hasImageInput && isFreeCloudAIEnabled()) {
    return (left.visionPriority ?? left.priority) - (right.visionPriority ?? right.priority);
  }
  if (options.task && ["route_selection", "json_classification", "coding", "workflow_reasoning",
    "research_synthesis", "deep_business_reasoning", "memory_tagging"].includes(options.task)) {
    if (left.id === "nvidia" && right.id !== "nvidia") return -1;
    if (right.id === "nvidia" && left.id !== "nvidia") return 1;
  }

  if (options.routingMode === "quality") {
    const scoreDifference =
      getProviderQualityScore(right, options) -
      getProviderQualityScore(left, options);
    if (scoreDifference !== 0) {
      return scoreDifference;
    }
  }

  const leftLatency = left.health?.latencyMs;
  const rightLatency = right.health?.latencyMs;
  if (
    options.routingMode !== "quality" &&
    typeof leftLatency === "number" &&
    typeof rightLatency === "number" &&
    Math.abs(leftLatency - rightLatency) > 50
  ) {
    return leftLatency - rightLatency;
  }

  return left.priority - right.priority;
}

function buildDecision(params: {
  provider: ModelProviderConfig | null;
  providerModel: string | null;
  options: ModelRouteOptions;
  fallbacksTried: string[];
  unavailableReason?: string | null;
  reason?: string;
}) {
  const now = params.options.now ?? new Date();
  const task = params.options.task ?? "chat_assistant";
  const taskDefaults = getTaskDefaults(task);
  const requiredCapabilities = [
    ...(params.options.requiredCapabilities ?? taskDefaults.requiredCapabilities),
  ];

  if (params.options.hasImageInput && !requiredCapabilities.includes("vision")) {
    requiredCapabilities.push("vision");
  }

  const routingReason = params.options.routing
    ? `${params.options.routingMode === "quality" ? "Quality" : "Fast"} router chose ${task}${
        params.options.routing.reason ? `: ${params.options.routing.reason}` : ""
      }.`
    : null;

  return {
    providerId: params.provider?.id ?? null,
    providerName: params.provider?.name ?? null,
    providerModel: params.providerModel,
    costTier: params.provider?.costTier ?? null,
    baseUrl: params.provider?.baseUrl ?? null,
    reason:
      params.reason ??
      (routingReason && params.provider
        ? `${routingReason} Selected ${params.provider.name} for the final answer.`
        : params.provider
          ? `Selected ${params.provider.name} for ${task}: ${taskDefaults.description}`
          : "No configured model provider is currently available."),
    requestedModel: normalizeProviderModel(params.options.requestedProviderModel),
    task,
    requiredCapabilities,
    localPreferred: params.options.allowLocal !== false,
    fallbacksTried: params.fallbacksTried,
    fallbackFailures: params.options.fallbackFailures ?? [],
    unavailableReason: params.unavailableReason ?? null,
    capabilities: params.provider?.capabilities ?? [],
    cacheStatus: "bypass" as const,
    routingMode: params.options.routingMode ?? "fast",
    routing: params.options.routing ?? null,
    selectedAt: now.toISOString(),
  } satisfies ModelRouteDecision;
}

export function selectModelRouteCandidate(
  providers: ModelProviderConfig[],
  options: ModelRouteOptions = {}
): {
  provider: ModelProviderConfig | null;
  providerModel: string | null;
  decision: ModelRouteDecision;
} {
  const excluded = new Set(options.excludeProviderIds ?? []);
  const orderedProviders = [...providers].sort((left, right) =>
    compareRouteProviders(left, right, options)
  );
  const fallbacksTried: string[] = [];

  for (const provider of orderedProviders) {
    if (options.providerId && provider.id !== options.providerId) {
      continue;
    }

    if (excluded.has(provider.id) || !providerSupportsRequest(provider, options)) {
      fallbacksTried.push(provider.id);
      continue;
    }

    const providerModel = selectProviderModel(provider, options);
    if (!providerModel) {
      fallbacksTried.push(provider.id);
      continue;
    }

    return {
      provider,
      providerModel,
      decision: buildDecision({
        provider,
        providerModel,
        options,
        fallbacksTried,
      }),
    };
  }

  return {
    provider: null,
    providerModel: null,
    decision: buildDecision({
      provider: null,
      providerModel: null,
      options,
      fallbacksTried,
      unavailableReason:
        "Configure NVIDIA_API_KEY, OPENROUTER_API_KEY, or add an optional provider key.",
    }),
  };
}

export class ProviderHealthManager {
  private health = new Map<ModelProviderId, ModelProviderHealth>();

  get(providerId: ModelProviderId) {
    const cached = this.health.get(providerId);
    if (!cached) {
      return undefined;
    }

    if (Date.now() - new Date(cached.checkedAt).getTime() > HEALTH_TTL_MS) {
      return undefined;
    }

    return cached;
  }

  getAll(): Partial<Record<ModelProviderId, ModelProviderHealth>> {
    const result: Partial<Record<ModelProviderId, ModelProviderHealth>> = {};
    for (const providerId of this.health.keys()) {
      const value = this.get(providerId);
      if (value) {
        result[providerId] = value;
      }
    }
    return result;
  }

  markSuccess(providerId: ModelProviderId, latencyMs?: number) {
    this.health.set(providerId, {
      status: "available",
      checkedAt: new Date().toISOString(),
      latencyMs,
      reason: "Provider responded successfully.",
    });
  }

  markFailure(
    providerId: ModelProviderId,
    reason: string,
    options: { rateLimited?: boolean; timeout?: boolean; retryAfterMs?: number } = {}
  ) {
    const previous = this.health.get(providerId);
    const now = new Date();
    this.health.set(providerId, {
      status: options.rateLimited ? "rate_limited" : "unreachable",
      checkedAt: now.toISOString(),
      reason,
      rateLimitResetAt: options.retryAfterMs
        ? new Date(now.getTime() + options.retryAfterMs).toISOString()
        : null,
      failureCount: (previous?.failureCount ?? 0) + 1,
      timeoutCount: (previous?.timeoutCount ?? 0) + (options.timeout ? 1 : 0),
    });
  }
}

export const providerHealthManager = new ProviderHealthManager();

export type ModelRuntimeHealth = {
  providerId: ModelProviderId;
  providerModel: string;
  status: "available" | "unreachable";
  checkedAt: string;
  reason?: string;
  statusCode?: number | null;
  failureCount?: number;
  latencyMs?: number;
};

export class ModelRuntimeHealthManager {
  private health = new Map<string, ModelRuntimeHealth>();

  private key(providerId: ModelProviderId, providerModel: string) {
    return `${providerId}:${providerModel}`;
  }

  get(providerId: ModelProviderId, providerModel: string) {
    const key = this.key(providerId, providerModel);
    const cached = this.health.get(key);
    if (!cached) {
      return undefined;
    }

    if (Date.now() - new Date(cached.checkedAt).getTime() > HEALTH_TTL_MS) {
      this.health.delete(key);
      return undefined;
    }

    return cached;
  }

  getAll() {
    const result: ModelRuntimeHealth[] = [];
    for (const health of this.health.values()) {
      const current = this.get(health.providerId, health.providerModel);
      if (current) {
        result.push(current);
      }
    }
    return result;
  }

  getUnavailableModels(): Partial<Record<ModelProviderId, string[]>> {
    const unavailable: Partial<Record<ModelProviderId, string[]>> = {};
    for (const health of this.getAll()) {
      if (health.status !== "unreachable") {
        continue;
      }

      const models = unavailable[health.providerId] ?? [];
      models.push(health.providerModel);
      unavailable[health.providerId] = models;
    }
    return unavailable;
  }

  markSuccess(
    providerId: ModelProviderId,
    providerModel: string,
    latencyMs?: number
  ) {
    this.health.set(this.key(providerId, providerModel), {
      providerId,
      providerModel,
      status: "available",
      checkedAt: new Date().toISOString(),
      reason: "Model responded successfully.",
      latencyMs,
    });
  }

  markFailure(
    providerId: ModelProviderId,
    providerModel: string,
    reason: string,
    statusCode?: number | null
  ) {
    const previous = this.health.get(this.key(providerId, providerModel));
    this.health.set(this.key(providerId, providerModel), {
      providerId,
      providerModel,
      status: "unreachable",
      checkedAt: new Date().toISOString(),
      reason,
      statusCode,
      failureCount: (previous?.failureCount ?? 0) + 1,
    });
  }
}

export const modelRuntimeHealthManager = new ModelRuntimeHealthManager();

export class AIProviderRouter {
  constructor(
    private readonly healthManager = providerHealthManager,
    private readonly modelHealthManager = modelRuntimeHealthManager
  ) {}

  async getProviders(options: { isDesktopApp?: boolean } = {}) {
    const settings = await loadAIProviderSettings();

    return buildModelProviderConfigs({
      isDesktopApp: options.isDesktopApp,
      providerHealth: this.healthManager.getAll(),
      settings,
    });
  }

  async selectRoute(options: ResolveModelForChatOptions = {}) {
    const settings = await loadAIProviderSettings();
    const providers = await this.getProviders({ isDesktopApp: options.isDesktopApp });
    return selectModelRouteCandidate(providers, {
      requestedProviderModel: options.requestedProviderModel,
      providerId: options.providerId,
      task: options.task,
      hasImageInput: options.hasImageInput,
      allowLocal: true,
      allowPremium: options.allowPremium ?? settings?.allowPremium,
      maxCostTier:
        options.maxCostTier ??
        settings?.maxCostTier ??
        getTaskDefaults(options.task).maxCostTier,
      requiredCapabilities: options.requiredCapabilities,
      excludeProviderIds: options.excludeProviderIds,
      excludeProviderModels: normalizeProviderModel(
        options.requestedProviderModel
      )
        ? undefined
        : this.modelHealthManager.getUnavailableModels(),
      routingMode: options.routingMode,
      routing: options.routing,
    });
  }
}

export const aiProviderRouter = new AIProviderRouter();

function createProviderLanguageModel(providerConfig: ModelProviderConfig, modelId: string, quality = false) {
  const headerBudget = quality ? 90_000 : providerConfig.id === "ollama" ? 60_000 : 8_000;
  const resolvedModelId =
    providerConfig.id === "openrouter"
      ? ensureOpenRouterFreeModel(modelId)
      : modelId;

  const provider = createOpenAICompatible({
    name: providerConfig.id,
    baseURL: providerConfig.baseUrl,
    apiKey: getProviderApiKey(providerConfig, resolvedModelId),
    includeUsage: providerConfig.includeUsage,
    supportsStructuredOutputs: providerConfig.supportsStructuredOutputs,
    headers: providerConfig.attributionHeaders,
    fetch: providerConfig.id === "groq"
      ? createQuotaAwareProviderFetch(headerBudget)
      : createProviderFetch(headerBudget),
  });

  return provider.chatModel(resolvedModelId);
}

function getErrorStatusCode(error: unknown) {
  if (!error || typeof error !== "object") {
    return null;
  }

  const record = error as Record<string, unknown>;
  const candidates = [
    record.statusCode,
    record.status,
    record.response && typeof record.response === "object"
      ? (record.response as Record<string, unknown>).status
      : undefined,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === "number" && Number.isFinite(candidate)) {
      return candidate;
    }
  }

  return null;
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function isProviderWideAIError(error: unknown) {
  const message = getErrorMessage(error).toLowerCase();
  const statusCode = getErrorStatusCode(error);

  return (
    statusCode === 401 ||
    statusCode === 403 ||
    statusCode === 429 ||
    statusCode === 502 ||
    statusCode === 503 ||
    statusCode === 504 ||
    message.includes("invalid api key") ||
    message.includes("unauthorized") ||
    message.includes("forbidden") ||
    message.includes("rate limit") ||
    message.includes("temporarily overloaded") ||
    message.includes("service unavailable") ||
    message.includes("econnreset") ||
    message.includes("fetch failed") ||
    message.includes("response headers timed out") ||
    message.includes("network")
  );
}

export function isRetryableAIError(
  error: unknown,
  allowModelFallback = false
) {
  const message = getErrorMessage(error).toLowerCase();
  const statusCode = getErrorStatusCode(error);

  if (
    statusCode === 408 ||
    statusCode === 413 ||
    statusCode === 429 ||
    (typeof statusCode === "number" && statusCode >= 500)
  ) {
    return true;
  }

  if (
    allowModelFallback &&
    (message.trim() === "provider returned error" ||
      statusCode === 400 ||
      statusCode === 401 ||
      statusCode === 403 ||
      statusCode === 404 ||
      statusCode === 410 ||
      statusCode === 422 ||
      message.includes("no object generated") ||
      message.includes("did not match schema") ||
      message.includes("invalid json") ||
      message.includes("failed to parse"))
  ) {
    return true;
  }

  if (
    message.includes("timeout") ||
    message.includes("timed out") ||
    message.includes("internal server error") ||
    message.includes("temporarily overloaded") ||
    message.includes("service unavailable") ||
    message.includes("no output generated") ||
    message.includes("empty response") ||
    message.includes("rate limit") ||
    message.includes("429") ||
    message.includes("econnreset") ||
    message.includes("fetch failed") ||
    message.includes("network") ||
    message.includes("aborted") ||
    (error instanceof Error && error.name === "AbortError")
  ) {
    return true;
  }

  return false;
}

function createFailureRecord(
  provider: ModelProviderConfig,
  providerModel: string | null,
  error: unknown,
  options: { allowModelFallback?: boolean } = {}
): ProviderFailureRecord {
  const statusCode = getErrorStatusCode(error);
  return {
    providerId: provider.id,
    providerModel,
    reason: getErrorMessage(error).slice(0, 500),
    retryable: isRetryableAIError(error, options.allowModelFallback),
    scope: isProviderWideAIError(error) ? "provider" : "model",
    statusCode,
    failedAt: new Date().toISOString(),
  };
}

function createCacheKey(request: CompletionBaseRequest) {
  const payload = JSON.stringify({
    task: request.task ?? "chat_assistant",
    system: request.system ?? "",
    prompt: request.prompt ?? "",
    messages: request.messages ?? [],
    projectId: request.projectId ?? null,
    userId: request.userId ?? null,
  });

  return createHash("sha256").update(payload).digest("hex");
}

function prunePromptCache() {
  const now = Date.now();
  for (const [key, entry] of promptCache.entries()) {
    if (entry.expiresAt <= now) {
      promptCache.delete(key);
    }
  }

  while (promptCache.size > PROMPT_CACHE_MAX_ENTRIES) {
    const firstKey = promptCache.keys().next().value as string | undefined;
    if (!firstKey) {
      break;
    }
    promptCache.delete(firstKey);
  }
}

async function recordAIProviderEvent(payload: Record<string, unknown>) {
  try {
    const [{ adminDb }, { COLLECTIONS }] = await Promise.all([
      import("../firebase/admin"),
      import("../firebase/schema"),
    ]);
    await adminDb.collection(COLLECTIONS.AI_PROVIDER_EVENTS).add(
      sanitizeFirestoreDocumentData({
        ...compactDiagnosticPayload(payload),
        created_at: new Date().toISOString(),
        expires_at: diagnosticExpiry("ai_provider_events"),
      })
    );
  } catch (error) {
    log.warn("Failed to record AI provider event:", error);
  }
}

async function recordAIUsageEvent(payload: Record<string, unknown>) {
  // Every model call a signed-in user triggers draws on the same daily token budget.
  if (typeof payload.user_id === "string" && !payload.api_endpoint && !payload.anonymous) {
    recordFreeCloudUsage(payload.user_id, payload.usage);
  }
  try {
    const [{ adminDb }, { COLLECTIONS }] = await Promise.all([
      import("../firebase/admin"),
      import("../firebase/schema"),
    ]);
    await adminDb.collection(COLLECTIONS.AI_USAGE_EVENTS).add(
      sanitizeFirestoreDocumentData({
        ...compactDiagnosticPayload(payload),
        created_at: new Date().toISOString(),
        expires_at: diagnosticExpiry("ai_usage_events"),
      })
    );
  } catch (error) {
    log.warn("Failed to record AI usage event:", error);
  }
}

export function serializeAIUsageContext(
  context: AIUsageContext | undefined
): Record<string, unknown> {
  if (!context) return {};
  return {
    source: context.source,
    api_endpoint: context.endpoint,
    request_id: context.requestId,
    api_key_id: context.apiKeyId,
    anonymous: context.anonymous,
  };
}

export function sanitizeFirestoreDocumentData(
  value: Record<string, unknown>
): Record<string, unknown> {
  const sanitized = sanitizeFirestoreValue(value);
  return sanitized && typeof sanitized === "object" && !Array.isArray(sanitized)
    ? (sanitized as Record<string, unknown>)
    : {};
}

function sanitizeFirestoreValue(value: unknown): unknown {
  if (value === undefined) {
    return undefined;
  }

  if (value === null || typeof value !== "object") {
    return value;
  }

  if (value instanceof Date) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => {
      const sanitized = sanitizeFirestoreValue(item);
      return sanitized === undefined ? null : sanitized;
    });
  }

  const output: Record<string, unknown> = {};
  for (const [key, nestedValue] of Object.entries(value)) {
    const sanitized = sanitizeFirestoreValue(nestedValue);
    if (sanitized !== undefined) {
      output[key] = sanitized;
    }
  }
  return output;
}

function extractUsage(result: unknown) {
  if (!result || typeof result !== "object") {
    return null;
  }

  const usage = (result as Record<string, unknown>).usage;
  return usage && typeof usage === "object"
    ? (usage as Record<string, unknown>)
    : null;
}

function buildHeaders(
  _provider: ModelProviderConfig,
  _request: CompletionBaseRequest
) {
  return undefined;
}

export function isNvidiaNemotronReasoningModel(
  model: string | null | undefined
) {
  const normalizedModel = normalizeProviderModel(model);
  return normalizedModel
    ? NVIDIA_NEMOTRON_REASONING_MODELS.has(normalizedModel)
    : false;
}

export function buildProviderOptionsForRoute(params: {
  providerId: ModelProviderId | null | undefined;
  providerModel: string | null | undefined;
  enableReasoning?: boolean;
  /** Turns Nemotron thinking off; `enableReasoning` takes precedence. */
  disableReasoning?: boolean;
  reasoningBudget?: number;
}): ProviderOptions | undefined {
  if (params.providerId === "ollama") {
    return { ollama: { reasoningEffort: params.enableReasoning ? "medium" : "none" } };
  }
  if (params.providerId === "groq") {
    if (params.providerModel === GROQ_VISION_MODEL) return undefined;
    return { groq: {
      reasoningEffort: params.enableReasoning ? "medium" : "low",
      reasoning_format: "hidden",
    } };
  }
  if (params.providerId === "nvidia" && params.providerModel === NVIDIA_MODEL_IDS.qwen4) {
    return { nvidia: { chat_template_kwargs: { enable_thinking: !!params.enableReasoning } } };
  }
  const providerOptions = getProviderOptionsForModel(
    params.providerId,
    params.providerModel
  );
  const enableThinking = params.enableReasoning
    ? true
    : params.disableReasoning
      ? false
      : null;

  if (
    params.providerId !== "nvidia" ||
    enableThinking === null ||
    !isNvidiaNemotronReasoningModel(params.providerModel)
  ) {
    return providerOptions;
  }

  const nvidiaOptions = getProviderOptionsRecord(providerOptions, "nvidia");
  const chatTemplateOptions =
    nvidiaOptions.chat_template_kwargs &&
    typeof nvidiaOptions.chat_template_kwargs === "object" &&
    !Array.isArray(nvidiaOptions.chat_template_kwargs)
      ? (nvidiaOptions.chat_template_kwargs as Record<string, unknown>)
      : {};
  const chatTemplateKwargs = {
    ...chatTemplateOptions,
    enable_thinking: enableThinking,
  };

  if (!enableThinking) {
    return {
      ...providerOptions,
      nvidia: {
        ...nvidiaOptions,
        chat_template_kwargs: chatTemplateKwargs,
      },
    };
  }

  const reasoningBudget =
    params.reasoningBudget ??
    readPositiveIntegerEnv("NVIDIA_REASONING_BUDGET", 16384);

  return {
    ...providerOptions,
    nvidia: {
      ...nvidiaOptions,
      chat_template_kwargs: chatTemplateKwargs,
      reasoning_budget: reasoningBudget,
    },
  };
}

export class AICompletionService {
  constructor(
    private readonly router = aiProviderRouter,
    private readonly healthManager = providerHealthManager,
    private readonly modelHealthManager = modelRuntimeHealthManager
  ) {}

  private async resolveAttempt(
    request: CompletionBaseRequest,
    failures: ProviderFailureRecord[]
  ) {
    const providers = await this.router.getProviders({
      isDesktopApp: request.isDesktopApp,
    });
    const settings = await loadAIProviderSettings();
    const explicitModelRequested = Boolean(
      normalizeProviderModel(request.requestedProviderModel)
    );
    const excludedProviderModels = explicitModelRequested
      ? {}
      : this.modelHealthManager.getUnavailableModels();
    for (const failure of failures) {
      if (!failure.providerModel || failure.scope === "provider") {
        continue;
      }

      const models = excludedProviderModels[failure.providerId] ?? [];
      if (!models.includes(failure.providerModel)) {
        models.push(failure.providerModel);
      }
      excludedProviderModels[failure.providerId] = models;
    }
    return selectModelRouteCandidate(providers, {
      requestedProviderModel: request.requestedProviderModel,
      providerId: request.providerId,
      task: request.task,
      hasImageInput: request.hasImageInput,
      allowLocal: request.allowLocal ?? true,
      allowPremium: request.allowPremium ?? settings?.allowPremium,
      maxCostTier:
        request.maxCostTier ??
        settings?.maxCostTier ??
        getTaskDefaults(request.task).maxCostTier,
      excludeProviderIds: failures
        .filter(
          (failure) => failure.scope === "provider" || explicitModelRequested
        )
        .map((failure) => failure.providerId),
      requiredCapabilities: "tools" in request && request.tools &&
        Object.keys(request.tools).length > 0
        ? [...getTaskDefaults(request.task).requiredCapabilities, "tools"]
        : undefined,
      excludeProviderModels: excludedProviderModels,
      fallbackFailures: failures,
      routingMode: request.routingMode,
    });
  }

  async generateText(
    request: GenerateTextRequest
  ): Promise<AITextResult> {
    await assertFreeCloudAllowance(request.userId, request.usageContext);
    const usageMeter = currentApiUsageMeter();
    if (!usageMeter) return this.generateTextUnmetered(request);

    // A nested call made by public API tool work reserves its worst case
    // before it starts, so parallel tool calls cannot overspend the request's
    // hold, then is charged at the serving model's price. A cache hit and a
    // failed call cost nothing.
    const settle = usageMeter.reserveModelCall({
      prompt: [request.system, request.prompt, request.messages],
      maxOutputTokens: request.maxOutputTokens,
    });
    let costMicrousd = 0;
    try {
      const result = await this.generateTextUnmetered(request);
      if (!result.aiUnavailable && result.modelRoute?.cacheStatus !== "hit") {
        costMicrousd = usageMeter.modelCallCost(
          result.modelRoute?.providerModel,
          result.totalUsage ?? result.usage
        );
      }
      return result;
    } finally {
      settle(costMicrousd);
    }
  }

  private async generateTextUnmetered(
    request: GenerateTextRequest
  ): Promise<AITextResult> {
    const cacheKey = request.cache ? createCacheKey(request) : null;
    if (cacheKey) {
      prunePromptCache();
      const cached = promptCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        const hit = cached.value as AITextResult;
        return { ...hit, modelRoute: { ...hit.modelRoute, cacheStatus: "hit" } };
      }
    }

    const failures: ProviderFailureRecord[] = [];

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const route = await this.resolveAttempt(request, failures);
      if (!route.provider || !route.providerModel) {
        return {
          text: buildNoModelConfiguredMessage(),
          finishReason: "stop",
          modelRoute: route.decision,
          aiUnavailable: true,
        };
      }

      const model = createProviderLanguageModel(route.provider, route.providerModel);
      const startedAt = Date.now();
      const controller = request.timeoutMs ? new AbortController() : null;
      const timeout = controller
        ? setTimeout(() => controller.abort(), request.timeoutMs)
        : null;

      try {
        const result = await aiGenerateText({
          model,
          system: request.system,
          prompt: request.prompt,
          messages: request.messages as never,
          maxOutputTokens: providerOutputBudget(route.provider.id, request.maxOutputTokens),
          temperature: request.temperature,
          tools: request.tools as never,
          stopWhen: request.stopWhen as never,
          prepareStep: request.prepareStep as never,
          headers: buildHeaders(route.provider, request),
          providerOptions: buildProviderOptionsForRoute({
            providerId: route.provider.id,
            providerModel: route.providerModel,
            enableReasoning: request.enableProviderReasoning,
            disableReasoning: request.disableProviderReasoning,
            reasoningBudget: request.reasoningBudget,
          }),
          abortSignal: request.abortSignal ?? controller?.signal,
        });
        const latencyMs = Date.now() - startedAt;
        const usage = extractUsage(result);
        this.healthManager.markSuccess(route.provider.id, latencyMs);
        this.modelHealthManager.markSuccess(
          route.provider.id,
          route.providerModel,
          latencyMs
        );
        route.decision.latencyMs = latencyMs;
        route.decision.usage = usage;
        route.decision.cacheStatus = cacheKey ? "miss" : "bypass";

        void recordAIUsageEvent({
          user_id: request.userId ?? null,
          project_id: request.projectId ?? null,
          chat_id: request.chatId ?? null,
          task: route.decision.task,
          provider_id: route.provider.id,
          provider_model: route.providerModel,
          cost_tier: route.provider.costTier,
          latency_ms: latencyMs,
          usage,
          route: route.decision,
          ...serializeAIUsageContext(request.usageContext),
        });

        // `generateText` returns a class instance whose `text`, `content`,
        // `finishReason`, `usage`, and tool fields are prototype getters, so a
        // bare spread silently drops all of them. Read them explicitly.
        const finalResult = {
          ...result,
          text: result.text,
          content: result.content,
          reasoningText: result.reasoningText,
          files: result.files,
          toolCalls: result.toolCalls,
          toolResults: result.toolResults,
          finishReason: result.finishReason,
          usage: result.usage,
          // `usage` is only the last step; a tool-enabled generation bills on
          // the sum of every step.
          totalUsage: result.totalUsage,
          warnings: result.warnings,
          response: result.response,
          providerMetadata: result.providerMetadata,
          modelRoute: route.decision,
        } as AITextResult;
        if (cacheKey) {
          promptCache.set(cacheKey, {
            expiresAt: Date.now() + PROMPT_CACHE_TTL_MS,
            value: finalResult,
          });
        }
        return finalResult;
      } catch (error) {
        if (request.abortSignal?.aborted) throw error;
        const failure = createFailureRecord(
          route.provider,
          route.providerModel,
          error,
          {
            allowModelFallback: !normalizeProviderModel(
              request.requestedProviderModel
            ),
          }
        );
        failures.push(failure);
        this.modelHealthManager.markFailure(
          route.provider.id,
          route.providerModel,
          failure.reason,
          failure.statusCode
        );
        if (failure.scope === "provider") {
          this.healthManager.markFailure(route.provider.id, failure.reason, {
            rateLimited: failure.statusCode === 429,
            timeout: failure.reason.toLowerCase().includes("timeout"),
          });
        }
        void recordAIProviderEvent({
          user_id: request.userId ?? null,
          project_id: request.projectId ?? null,
          chat_id: request.chatId ?? null,
          task: route.decision.task,
          type: "provider_failure",
          provider_id: route.provider.id,
          provider_model: route.providerModel,
          retryable: failure.retryable,
          status_code: failure.statusCode ?? null,
          reason: failure.reason,
          route: route.decision,
          ...serializeAIUsageContext(request.usageContext),
        });

        if (!failure.retryable) {
          throw error;
        }
      } finally {
        if (timeout) {
          clearTimeout(timeout);
        }
      }
    }

    return {
      text: buildNoModelConfiguredMessage(),
      finishReason: "stop",
      modelRoute: buildDecision({
        provider: null,
        providerModel: null,
        options: {
          task: request.task,
          providerId: request.providerId,
          requestedProviderModel: request.requestedProviderModel,
          fallbackFailures: failures,
        },
        fallbacksTried: failures.map(
          (failure) =>
            `${failure.providerId}${failure.providerModel ? `:${failure.providerModel}` : ""}`
        ),
        unavailableReason: "All configured AI providers failed or were rate limited.",
      }),
      aiUnavailable: true,
    };
  }

  async generateObject<TSchema extends z.ZodTypeAny>(
    request: GenerateObjectRequest<TSchema>
  ): Promise<AIObjectResult<z.infer<TSchema>>> {
    await assertFreeCloudAllowance(request.userId, request.usageContext);
    const failures: ProviderFailureRecord[] = [];

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const route = await this.resolveAttempt(
        {
          ...request,
          task: request.task ?? "json_classification",
        },
        failures
      );
      if (!route.provider || !route.providerModel) {
        throw new Error(route.decision.unavailableReason ?? route.decision.reason);
      }

      const model = createProviderLanguageModel(route.provider, route.providerModel);
      const startedAt = Date.now();
      const controller = request.timeoutMs ? new AbortController() : null;
      const timeout = controller
        ? setTimeout(() => controller.abort(), request.timeoutMs)
        : null;

      try {
        const result = await aiGenerateObject({
          model,
          schema: request.schema,
          system: request.system,
          prompt: request.prompt,
          messages: request.messages as never,
          maxOutputTokens: providerOutputBudget(route.provider.id, request.maxOutputTokens),
          temperature: request.temperature,
          abortSignal: controller?.signal,
          headers: buildHeaders(route.provider, request),
          providerOptions: buildProviderOptionsForRoute({
            providerId: route.provider.id,
            providerModel: route.providerModel,
            enableReasoning: request.enableProviderReasoning,
            disableReasoning: request.disableProviderReasoning,
            reasoningBudget: request.reasoningBudget,
          }),
        });
        const latencyMs = Date.now() - startedAt;
        const usage = extractUsage(result);
        this.healthManager.markSuccess(route.provider.id, latencyMs);
        this.modelHealthManager.markSuccess(
          route.provider.id,
          route.providerModel,
          latencyMs
        );
        route.decision.latencyMs = latencyMs;
        route.decision.usage = usage;

        void recordAIUsageEvent({
          user_id: request.userId ?? null,
          project_id: request.projectId ?? null,
          chat_id: request.chatId ?? null,
          task: route.decision.task,
          provider_id: route.provider.id,
          provider_model: route.providerModel,
          cost_tier: route.provider.costTier,
          latency_ms: latencyMs,
          usage,
          route: route.decision,
          ...serializeAIUsageContext(request.usageContext),
        });

        return {
          ...result,
          modelRoute: route.decision,
        } as AIObjectResult<z.infer<TSchema>>;
      } catch (error) {
        const failure = createFailureRecord(
          route.provider,
          route.providerModel,
          error,
          {
            allowModelFallback: !normalizeProviderModel(
              request.requestedProviderModel
            ),
          }
        );
        failures.push(failure);
        this.modelHealthManager.markFailure(
          route.provider.id,
          route.providerModel,
          failure.reason,
          failure.statusCode
        );
        if (failure.scope === "provider") {
          this.healthManager.markFailure(route.provider.id, failure.reason, {
            rateLimited: failure.statusCode === 429,
            timeout: failure.reason.toLowerCase().includes("timeout"),
          });
        }
        void recordAIProviderEvent({
          user_id: request.userId ?? null,
          project_id: request.projectId ?? null,
          chat_id: request.chatId ?? null,
          task: route.decision.task,
          type: "provider_failure",
          provider_id: route.provider.id,
          provider_model: route.providerModel,
          retryable: failure.retryable,
          status_code: failure.statusCode ?? null,
          reason: failure.reason,
          route: route.decision,
          ...serializeAIUsageContext(request.usageContext),
        });

        if (!failure.retryable) {
          throw error;
        }
      } finally {
        if (timeout) {
          clearTimeout(timeout);
        }
      }
    }

    throw new Error("All configured AI providers failed or were rate limited.");
  }

  async streamText(
    request: StreamTextRequest
  ): Promise<{
    result: AIStreamTextResult;
    modelRoute: ModelRouteDecision;
    provider: ModelProviderConfig | null;
  }> {
    await assertFreeCloudAllowance(request.userId, request.usageContext);
    const route = await this.resolveAttempt(request, []);
    if (!route.provider || !route.providerModel) {
      throw new Error(route.decision.unavailableReason ?? route.decision.reason);
    }

    const model = createProviderLanguageModel(route.provider, route.providerModel);
    const startedAt = Date.now();
    const result = aiStreamText({
      model,
      abortSignal: request.abortSignal,
      system: request.system,
      prompt: request.prompt,
      messages: request.messages as never,
      maxOutputTokens: providerOutputBudget(route.provider.id, request.maxOutputTokens),
      temperature: request.temperature,
      tools: request.tools as never,
      stopWhen: request.stopWhen as never,
      prepareStep: request.prepareStep as never,
      headers: buildHeaders(route.provider, request),
      providerOptions: buildProviderOptionsForRoute({
        providerId: route.provider.id,
        providerModel: route.providerModel,
        enableReasoning: request.enableProviderReasoning,
        disableReasoning: request.disableProviderReasoning,
        reasoningBudget: request.reasoningBudget,
      }),
      onFinish: async (event) => {
        const latencyMs = Date.now() - startedAt;
        const usage = extractUsage(event);
        this.healthManager.markSuccess(route.provider!.id, latencyMs);
        this.modelHealthManager.markSuccess(
          route.provider!.id,
          route.providerModel!,
          latencyMs
        );
        route.decision.latencyMs = latencyMs;
        route.decision.usage = usage;
        void recordAIUsageEvent({
          user_id: request.userId ?? null,
          project_id: request.projectId ?? null,
          chat_id: request.chatId ?? null,
          task: route.decision.task,
          provider_id: route.provider!.id,
          provider_model: route.providerModel,
          cost_tier: route.provider!.costTier,
          latency_ms: latencyMs,
          usage,
          route: route.decision,
          ...serializeAIUsageContext(request.usageContext),
        });
        await request.onFinish?.(event, route.decision);
      },
      onError: async (event) => {
        // A caller stopping its own stream is not a provider health failure.
        if (request.abortSignal?.aborted) {
          await request.onError?.(event);
          return;
        }
        const error =
          event && typeof event === "object" && "error" in event
            ? (event as { error?: unknown }).error
            : event;
        const failure = createFailureRecord(
          route.provider!,
          route.providerModel,
          error,
          {
            allowModelFallback: !normalizeProviderModel(
              request.requestedProviderModel
            ),
          }
        );
        route.decision.fallbackFailures = [failure];
        this.modelHealthManager.markFailure(
          route.provider!.id,
          route.providerModel!,
          failure.reason,
          failure.statusCode
        );
        if (failure.scope === "provider") {
          this.healthManager.markFailure(route.provider!.id, failure.reason, {
            rateLimited: failure.statusCode === 429,
            timeout: failure.reason.toLowerCase().includes("timeout"),
          });
        }
        void recordAIProviderEvent({
          user_id: request.userId ?? null,
          project_id: request.projectId ?? null,
          chat_id: request.chatId ?? null,
          task: route.decision.task,
          type: "stream_failure",
          provider_id: route.provider!.id,
          provider_model: route.providerModel,
          retryable: failure.retryable,
          status_code: failure.statusCode ?? null,
          reason: failure.reason,
          route: route.decision,
          ...serializeAIUsageContext(request.usageContext),
        });
        await request.onError?.(event);
      },
    });

    return {
      result: ensureAIStreamTextResult(result),
      modelRoute: route.decision,
      provider: route.provider,
    };
  }
}

export const aiCompletionService = new AICompletionService();

export function recordModelRouteSuccess(
  decision: ModelRouteDecision,
  latencyMs?: number
) {
  if (!decision.providerId || !decision.providerModel) {
    return;
  }

  providerHealthManager.markSuccess(decision.providerId, latencyMs);
  modelRuntimeHealthManager.markSuccess(
    decision.providerId,
    decision.providerModel,
    latencyMs
  );
}

export function recordModelRouteFailure(
  decision: ModelRouteDecision,
  error: unknown
) {
  if (!decision.providerId || !decision.providerModel) {
    return;
  }

  const reason = getErrorMessage(error).slice(0, 500);
  const statusCode = getErrorStatusCode(error);
  modelRuntimeHealthManager.markFailure(
    decision.providerId,
    decision.providerModel,
    reason,
    statusCode
  );

  if (isProviderWideAIError(error)) {
    providerHealthManager.markFailure(decision.providerId, reason, {
      rateLimited: statusCode === 429,
      timeout: reason.toLowerCase().includes("timeout"),
    });
  }
}

export async function getModelRouterHealth(options: {
  isDesktopApp?: boolean;
} = {}) {
  const settings = await loadAIProviderSettings();

  return buildModelProviderConfigs({
    isDesktopApp: options.isDesktopApp,
    providerHealth: providerHealthManager.getAll(),
    settings,
  }).map((provider) => {
    const health: ModelProviderHealth =
      provider.health ??
      (provider.configured
        ? {
            status: "configured",
            checkedAt: new Date().toISOString(),
            reason: "Provider credentials are configured.",
          }
        : {
            status: "unconfigured",
            checkedAt: new Date().toISOString(),
            reason: "Provider credentials are not configured.",
          });

    return {
      ...provider,
      health,
    };
  });
}

function normalizeRoutingText(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, 6000) : "";
}

function getQualityFallbackTask(task: AIProviderTask): AIProviderTask {
  return task === "chat_assistant" ? "deep_business_reasoning" : task;
}

function buildAutoRoutePrompt(params: {
  text: string;
  fallbackTask: AIProviderTask;
  routingMode: ModelRoutingMode;
}) {
  const modeGuidance =
    params.routingMode === "quality"
      ? "Thinking mode is on. Prioritize answer quality and deep reasoning over latency."
      : "Thinking mode is off. Prefer speed for simple requests, but choose quality for requests that need deep analysis, planning, or high-stakes business judgment.";

  return [
    "You are Rearvy's fast model router. Do not answer the user.",
    "Classify the latest user request so Rearvy can send it to the best final model.",
    modeGuidance,
    "Choose one task: chat_assistant, summary, email_draft, analytics_explanation, research_synthesis, content_creation, deep_business_reasoning, workflow_reasoning, coding, or screen_analysis.",
    "Use research_synthesis for multi-source research, source comparison, fact checking, investigations, or long documents.",
    "Use content_creation for scripts, articles, social posts, marketing copy, and other polished creative drafts.",
    "Use deep_business_reasoning for business strategy, forecasting, audits, tradeoffs, or requests where a shallow answer would be weak.",
    "Use workflow_reasoning for multi-step agent, browser, desktop, or automation planning.",
    "Use analytics_explanation for metrics, cohorts, revenue, conversion, or insight interpretation.",
    "Use email_draft for Gmail, replies, follow-ups, compose, or message-writing requests.",
    "Set answerPriority to speed, balanced, or quality. Pick quality when the final answer should be better even if slower.",
    `Fallback task from local heuristics: ${params.fallbackTask}.`,
    `User request:\n${params.text}`,
  ].join("\n\n");
}

function applyAutoRouteDecision(params: {
  decision: AutoRouteDecision | null;
  fallbackTask: AIProviderTask;
  routingMode: ModelRoutingMode;
  hasImageInput?: boolean;
}): {
  task: AIProviderTask;
  routingMode: ModelRoutingMode;
  answerPriority: AutoRouteAnswerPriority;
} {
  if (params.hasImageInput) {
    return {
      task: "screen_analysis" as AIProviderTask,
      routingMode: params.routingMode,
      answerPriority:
        params.routingMode === "quality" ? "quality" : "balanced",
    };
  }

  const task = params.decision?.task ?? params.fallbackTask;
  const answerPriority: AutoRouteAnswerPriority =
    params.routingMode === "quality"
      ? "quality"
      : params.decision?.answerPriority ?? "balanced";
  const finalRoutingMode: ModelRoutingMode =
    params.routingMode === "quality" ||
    answerPriority === "quality" ||
    task === "research_synthesis" ||
    task === "workflow_reasoning" ||
    task === "deep_business_reasoning"
      ? "quality"
      : "fast";

  return {
    task:
      finalRoutingMode === "quality"
        ? getQualityFallbackTask(task)
        : task,
    routingMode: finalRoutingMode,
    answerPriority,
  };
}

export async function resolveAutoRouteOptions(
  options: ResolveModelForChatOptions
): Promise<ResolveModelForChatOptions> {
  const routingText = normalizeRoutingText(options.routingText);
  const requestedProviderModel = normalizeProviderModel(
    options.requestedProviderModel
  );
  const initialRoutingMode = options.routingMode ?? "fast";
  const fallbackTask =
    options.task ??
    inferAIProviderTask({
      text: routingText,
      hasImageInput: options.hasImageInput,
    });
  const fallback = applyAutoRouteDecision({
    decision: null,
    fallbackTask,
    routingMode: initialRoutingMode,
    hasImageInput: options.hasImageInput,
  });
  const baseOptions: ResolveModelForChatOptions = {
    ...options,
    task: fallback.task,
    routingMode: fallback.routingMode,
    maxCostTier:
      options.maxCostTier ??
      (fallback.routingMode === "quality" ? "premium" : undefined),
  };

  if (
    !options.autoRoute ||
    readEnv("AI_ROUTER_MODE") === "heuristic" ||
    readLocalAIConfig().only ||
    options.providerId ||
    requestedProviderModel ||
    !routingText ||
    options.hasImageInput
  ) {
    return baseOptions;
  }

  if (readEnv("AI_ROUTER_MODE") === "decider") {
    // Only classify ambiguous, authenticated turns. Never send local-only,
    // metered, explicitly pinned, or excluded traffic to the decision API.
    if (fallbackTask !== "chat_assistant" || !options.routingUserId ||
        options.excludeProviderIds?.includes("nvidia") || options.maxCostTier === "local" ||
        currentApiUsageMeter() || routingText.length < 20) return baseOptions;
    const model = readEnv("NVIDIA_DECIDER_MODEL");
    await assertFreeCloudAllowance(options.routingUserId);
    const result = await decideTask(routingText, model, getNvidiaApiKey());
    if (!result) return baseOptions;
    recordFreeCloudUsage(options.routingUserId, result.usage);
    if (!result.task) return baseOptions;
    const applied = applyAutoRouteDecision({
      decision: { task: result.task, answerPriority: "balanced" },
      fallbackTask,
      routingMode: initialRoutingMode,
    });
    return {
      ...baseOptions,
      task: applied.task,
      routingMode: applied.routingMode,
      routing: {
        providerId: "nvidia",
        providerModel: model,
        selectedTask: applied.task,
        answerPriority: applied.answerPriority,
        reason: "High-confidence task classification",
      },
    };
  }

  if (isFreeCloudAIEnabled()) return baseOptions;

  try {
    const routeSelection = await aiCompletionService.generateObject({
      task: "route_selection",
      schema: AutoRouteDecisionSchema,
      prompt: buildAutoRoutePrompt({
        text: routingText,
        fallbackTask,
        routingMode: initialRoutingMode,
      }),
      maxOutputTokens: 180,
      temperature: 0,
      timeoutMs: readPositiveIntegerEnv(
        "AI_ROUTER_TIMEOUT_MS",
        initialRoutingMode === "quality" ? 4500 : 2500
      ),
      isDesktopApp: options.isDesktopApp,
      allowLocal: false,
      allowPremium: false,
      maxCostTier: "free",
      routingMode: "fast",
    });
    const applied = applyAutoRouteDecision({
      decision: routeSelection.object,
      fallbackTask,
      routingMode: initialRoutingMode,
      hasImageInput: options.hasImageInput,
    });

    return {
      ...options,
      task: applied.task,
      routingMode: applied.routingMode,
      maxCostTier:
        options.maxCostTier ??
        (applied.routingMode === "quality" ? "premium" : undefined),
      routing: {
        providerId: routeSelection.modelRoute.providerId,
        providerModel: routeSelection.modelRoute.providerModel,
        selectedTask: applied.task,
        answerPriority: applied.answerPriority,
        reason: routeSelection.object.reason?.trim() || null,
      },
    };
  } catch (error) {
    log.warn("Fast AI model routing unavailable; using fallback task.", error);
    return baseOptions;
  }
}

export async function resolveModelForChat(
  options: ResolveModelForChatOptions = {}
): Promise<RoutedChatModel> {
  const routeOptions = await resolveAutoRouteOptions(options);
  const route = await aiProviderRouter.selectRoute(routeOptions);

  if (!route.provider || !route.providerModel) {
    return {
      model: null,
      decision: route.decision,
      provider: null,
    };
  }

  return {
    model: createProviderLanguageModel(route.provider, route.providerModel, routeOptions.routingMode === "quality"),
    decision: route.decision,
    provider: route.provider,
  };
}

export function buildNoModelConfiguredMessage() {
  return [
    "No AI model provider is available right now.",
    "Rearvy can still use synced business data, cached insights, and approved desktop workflows.",
    "Add NVIDIA free inference or configure an optional provider to generate a live AI response.",
  ].join(" ");
}

export function sanitizeModelRouteForClient(decision: ModelRouteDecision) {
  return {
    ...decision,
    baseUrl: null,
  };
}

export function inferAIProviderTask(params: {
  text?: string | null;
  hasImageInput?: boolean;
  needsJson?: boolean;
}): AIProviderTask {
  if (params.hasImageInput) {
    return "screen_analysis";
  }

  if (params.needsJson) {
    return "json_classification";
  }

  const text = params.text?.toLowerCase() ?? "";

  if (/\b(debug|refactor|implement|unit tests?|stack trace|typescript|javascript|python|sql query|write (?:some |a )?code|fix (?:the |a )?bug)\b/.test(text)) {
    return "coding";
  }

  if (/\b(summarize|summary|recap|dashboard summary|tl;dr)\b/.test(text)) {
    return "summary";
  }

  if (/\b(email|gmail|reply|draft|compose|follow[-\s]?up)\b/.test(text)) {
    return "email_draft";
  }

  if (
    /\b(research|find (?:credible )?sources?|compare sources?|fact[-\s]?check|investigate|literature review|market research|competitive research|research report)\b/.test(
      text
    )
  ) {
    return "research_synthesis";
  }

  if (/\b(analytics|explain|insight|metric|conversion|revenue|cohort|trend)\b/.test(text)) {
    return "analytics_explanation";
  }

  if (/\b(strategy|reason deeply|deep reasoning|business plan|forecast|scenario|what if|optimi[sz]e)\b/.test(text)) {
    return "deep_business_reasoning";
  }

  if (detectContentCreationIntent(params.text)) {
    return "content_creation";
  }

  if (/\b(workflow|automation|automate|agent|plan steps)\b/.test(text)) {
    return "workflow_reasoning";
  }

  return "chat_assistant";
}
