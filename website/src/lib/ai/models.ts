import type { SubscriptionPlan } from "@/lib/plans";
import { NVIDIA_MODEL_IDS } from "./model-catalog";

export type BuiltInChatModelTier =
  | "rearvy-general-5.5"
  | "rearvy-expert-2.7"
  | "auto"
  | "gamma"
  | "kimi-k2.5"
  | "nemotron-lightning"
  | "nemotron-super"
  | "nemotron-ultra"
  | "nemotron-omni"
  | "step-3.7-flash"
  | "glm-5.2"
  | "glm-5.1"
  | "deepseek-v4-pro"
  | "mistral-small";
export type ChatModelApiKeySource =
  | "nvidia"
  | "gamma"
  | "rearvy-general-5.5"
  | "rearvy-expert-2.7"
  | "kimi-k2.5"
  | "nemotron-lightning"
  | "nemotron-super"
  | "nemotron-ultra"
  | "nemotron-omni"
  | "step-3.7-flash"
  | "glm-5.2"
  | "glm-5.1"
  | "deepseek-v4-pro"
  | "mistral"
  | "openrouter";
export const CLAUDE_LINKED_MODEL_TIER = "claude-linked" as const;
export type ChatModelTier = BuiltInChatModelTier | `custom:${string}` | typeof CLAUDE_LINKED_MODEL_TIER | "desktop:claude" | "desktop:chatgpt";

export type ChatModelOption = {
  id: ChatModelTier;
  label: string;
  description: string;
  provider: "auto" | "nvidia" | "mistral" | "openrouter";
  providerModel: string;
  visionProviderModel?: string;
  apiKeySource: ChatModelApiKeySource;
  isCustom?: boolean;
};

const CUSTOM_MODEL_PREFIX = "custom:";
export const DEFAULT_CHAT_MODEL_TIER: BuiltInChatModelTier = "auto";

function getApiKeySourceLabel(source: ChatModelApiKeySource) {
  if (source === "nvidia") {
    return "NVIDIA";
  }

  if (source === "gamma" || source === "rearvy-general-5.5") {
    return "Rearvy General 5.5";
  }

  if (source === "nemotron-lightning") {
    return "Nemotron 3.5 Lightning";
  }

  if (source === "nemotron-super") {
    return "Nemotron 3 Super";
  }

  if (source === "nemotron-ultra") {
    return "Nemotron Ultra";
  }

  if (source === "nemotron-omni" || source === "rearvy-expert-2.7") {
    return "Rearvy Expert 2.7";
  }

  if (source === "step-3.7-flash") {
    return "StepFun Step 3.7 Flash";
  }

  if (source === "glm-5.2") {
    return "GLM 5.2";
  }

  if (source === "glm-5.1") {
    return "GLM 5.1";
  }

  if (source === "deepseek-v4-pro") {
    return "DeepSeek V4 Pro";
  }

  if (source === "mistral") {
    return "Mistral";
  }

  if (source === "openrouter") {
    return "OpenRouter (Free)";
  }

  return "AI";
}

export const CHAT_MODEL_OPTIONS: Record<BuiltInChatModelTier, ChatModelOption> = {
  "rearvy-general-5.5": {
    id: "rearvy-general-5.5",
    label: "Rearvy General 5.5",
    description: "Nemotron Lightning for balanced general writing",
    provider: "nvidia",
    providerModel: NVIDIA_MODEL_IDS.nemotronLightning,
    visionProviderModel: NVIDIA_MODEL_IDS.nemotronOmni,
    apiKeySource: "gamma",
  },
  "rearvy-expert-2.7": {
    id: "rearvy-expert-2.7",
    label: "Rearvy Expert 2.7",
    description: "NVIDIA Nemotron 3 Nano Omni 30B A3B Reasoning",
    provider: "nvidia",
    providerModel: NVIDIA_MODEL_IDS.nemotronOmni,
    visionProviderModel: NVIDIA_MODEL_IDS.nemotronOmni,
    apiKeySource: "nemotron-omni",
  },
  auto: {
    id: "auto",
    label: "Rearvy",
    description: "Rearvy automatically assigns the strongest healthy specialist",
    provider: "auto",
    providerModel: "auto",
    apiKeySource: "gamma",
  },
  gamma: {
    id: "gamma",
    label: "Gamma",
    description: "Nemotron Lightning (balanced)",
    provider: "nvidia",
    providerModel: NVIDIA_MODEL_IDS.nemotronLightning,
    visionProviderModel: NVIDIA_MODEL_IDS.nemotronOmni,
    apiKeySource: "gamma",
  },
  "kimi-k2.5": {
    id: "kimi-k2.5",
    label: "Kimi K2.6",
    description: "Long-context multimodal agent; hosted availability may vary",
    provider: "nvidia",
    providerModel: NVIDIA_MODEL_IDS.kimiK2_6,
    visionProviderModel: NVIDIA_MODEL_IDS.kimiK2_6,
    apiKeySource: "kimi-k2.5",
  },

  "nemotron-lightning": {
    id: "nemotron-lightning",
    label: "Nemotron 3.5 Lightning 30B A3B",
    description: "Fast chat, summaries, drafting, and everyday analysis",
    provider: "nvidia",
    providerModel: NVIDIA_MODEL_IDS.nemotronLightning,
    visionProviderModel: NVIDIA_MODEL_IDS.nemotronOmni,
    apiKeySource: "nemotron-lightning",
  },
  "nemotron-super": {
    id: "nemotron-super",
    label: "Nemotron 3 Super 120B A12B",
    description: "Agent planning, tools, and multi-step workflows",
    provider: "nvidia",
    providerModel: NVIDIA_MODEL_IDS.nemotronSuper,
    visionProviderModel: NVIDIA_MODEL_IDS.nemotronOmni,
    apiKeySource: "nemotron-super",
  },
  "nemotron-ultra": {
    id: "nemotron-ultra",
    label: "Nemotron 3 Ultra 550B A55B",
    description: "Deep reasoning, research synthesis, and complex tradeoffs",
    provider: "nvidia",
    providerModel: NVIDIA_MODEL_IDS.nemotronUltra,
    visionProviderModel: NVIDIA_MODEL_IDS.nemotronOmni,
    apiKeySource: "nemotron-ultra",
  },
  "nemotron-omni": {
    id: "nemotron-omni",
    label: "Nemotron 3 Nano Omni 30B A3B",
    description: "Screens, images, documents, video, and audio understanding",
    provider: "nvidia",
    providerModel: NVIDIA_MODEL_IDS.nemotronOmni,
    visionProviderModel: NVIDIA_MODEL_IDS.nemotronOmni,
    apiKeySource: "nemotron-omni",
  },
  "step-3.7-flash": {
    id: "step-3.7-flash",
    label: "StepFun Step 3.7 Flash",
    description: "Structured JSON, routing, classification, and vision",
    provider: "nvidia",
    providerModel: NVIDIA_MODEL_IDS.step3_7Flash,
    visionProviderModel: NVIDIA_MODEL_IDS.step3_7Flash,
    apiKeySource: "step-3.7-flash",
  },
  "glm-5.2": {
    id: "glm-5.2",
    label: "GLM 5.2",
    description: "Legacy only — NVIDIA free endpoint is deprecated",
    provider: "nvidia",
    providerModel: NVIDIA_MODEL_IDS.glm5_2,
    visionProviderModel: NVIDIA_MODEL_IDS.nemotronOmni,
    apiKeySource: "glm-5.2",
  },
  "glm-5.1": {
    id: "glm-5.1",
    label: "GLM 5.1",
    description: "Legacy saved selection",
    provider: "nvidia",
    providerModel: NVIDIA_MODEL_IDS.glm5_1,
    visionProviderModel: NVIDIA_MODEL_IDS.nemotronOmni,
    apiKeySource: "glm-5.1",
  },
  "deepseek-v4-pro": {
    id: "deepseek-v4-pro",
    label: "DeepSeek V4 Pro",
    description: "Legacy only — use DeepSeek V4 Flash 0731",
    provider: "nvidia",
    providerModel: NVIDIA_MODEL_IDS.deepSeekV4Pro,
    apiKeySource: "deepseek-v4-pro",
  },
  "mistral-small": {
    id: "mistral-small",
    label: "Mistral Small",
    description: "Mistral Small Latest",
    provider: "mistral",
    providerModel: "mistral-small-latest",
    apiKeySource: "mistral",
  },
};

function toBuiltInChatModelTier(value: unknown): BuiltInChatModelTier | null {
  if (
    value === "rearvy-general-5.5" ||
    value === "rearvy-expert-2.7" ||
    value === "auto" ||
    value === "gamma" ||
    value === "kimi-k2.5" ||
    value === "nemotron-lightning" ||
    value === "nemotron-super" ||
    value === "nemotron-ultra" ||
    value === "nemotron-omni" ||
    value === "step-3.7-flash" ||
    value === "glm-5.1" ||
    value === "glm-5.2" ||
    value === "deepseek-v4-pro" ||
    value === "mistral-small"
  ) {
    return value;
  }

  return null;
}

function toChatModelApiKeySource(value: unknown): ChatModelApiKeySource | null {
  if (
    value === "nvidia" ||
    value === "gamma" ||
    value === "rearvy-general-5.5" ||
    value === "rearvy-expert-2.7" ||
    value === "kimi-k2.5" ||
    value === "nemotron-lightning" ||
    value === "nemotron-super" ||
    value === "nemotron-ultra" ||
    value === "nemotron-omni" ||
    value === "step-3.7-flash" ||
    value === "glm-5.1" ||
    value === "glm-5.2" ||
    value === "deepseek-v4-pro" ||
    value === "mistral" ||
    value === "openrouter"
  ) {
    return value;
  }

  return null;
}

function sanitizeChatModelLabel(value: string): string {
  return value.trim().slice(0, 64);
}

function sanitizeProviderModel(value: string): string {
  return value.trim().slice(0, 200);
}

export function buildCustomChatModelId(params: {
  providerModel: string;
  apiKeySource: ChatModelApiKeySource;
}): ChatModelTier {
  const providerModel = sanitizeProviderModel(params.providerModel);
  const encodedModel = encodeURIComponent(providerModel);
  return `${CUSTOM_MODEL_PREFIX}${params.apiKeySource}:${encodedModel}`;
}

export function parseCustomChatModelId(value: unknown): ChatModelOption | null {
  if (typeof value !== "string" || !value.startsWith(CUSTOM_MODEL_PREFIX)) {
    return null;
  }

  const raw = value.slice(CUSTOM_MODEL_PREFIX.length);
  const splitIndex = raw.indexOf(":");
  if (splitIndex <= 0) {
    return null;
  }

  const sourceRaw = raw.slice(0, splitIndex);
  const encodedProviderModel = raw.slice(splitIndex + 1);
  if (!encodedProviderModel) {
    return null;
  }

  const builtInSource = toChatModelApiKeySource(sourceRaw);
  if (!builtInSource) {
    return null;
  }

  let decodedProviderModel = "";
  try {
    decodedProviderModel = decodeURIComponent(encodedProviderModel);
  } catch {
    return null;
  }

  const providerModel = sanitizeProviderModel(decodedProviderModel);
  if (!providerModel) {
    return null;
  }

  return {
    id: value as ChatModelTier,
    label: sanitizeChatModelLabel(providerModel),
    description: `Custom model via ${getApiKeySourceLabel(
      builtInSource
    )} key`,
    provider:
      builtInSource === "mistral"
        ? "mistral"
        : builtInSource === "openrouter"
          ? "openrouter"
          : "nvidia",
    providerModel,
    apiKeySource: builtInSource,
    isCustom: true,
  };
}

export function createCustomChatModelOption(params: {
  label: string;
  providerModel: string;
  apiKeySource: ChatModelApiKeySource;
}): ChatModelOption | null {
  const providerModel = sanitizeProviderModel(params.providerModel);
  if (!providerModel) {
    return null;
  }

  const label = sanitizeChatModelLabel(params.label) || providerModel;
  const id = buildCustomChatModelId({
    providerModel,
    apiKeySource: params.apiKeySource,
  });

  return {
    id,
    label,
    description: `Custom model via ${getApiKeySourceLabel(
      params.apiKeySource
    )} key`,
    provider:
      params.apiKeySource === "mistral"
        ? "mistral"
        : params.apiKeySource === "openrouter"
          ? "openrouter"
          : "nvidia",
    providerModel,
    apiKeySource: params.apiKeySource,
    isCustom: true,
  };
}

export function sanitizeCustomChatModelOptions(
  models: ChatModelOption[]
): ChatModelOption[] {
  const seen = new Set<string>();
  const safeModels: ChatModelOption[] = [];

  for (const model of models) {
    if (!model?.isCustom) {
      continue;
    }

    const parsed = parseCustomChatModelId(model.id);
    if (!parsed || seen.has(parsed.id)) {
      continue;
    }

    safeModels.push({
      ...parsed,
      label: sanitizeChatModelLabel(model.label) || parsed.label,
      description: sanitizeChatModelLabel(model.description) || parsed.description,
    });
    seen.add(parsed.id);
  }

  return safeModels;
}

export function isChatModelTier(value: unknown): value is ChatModelTier {
  return toBuiltInChatModelTier(value) !== null || parseCustomChatModelId(value) !== null;
}

export function getAvailableChatModels(
  plan: SubscriptionPlan,
  customModels: ChatModelOption[] = []
): ChatModelOption[] {
  void plan;
  // Rearvy is the only product model. Keep custom and specialist model
  // parsing above for compatibility with existing settings, but never expose
  // those provider names in the user-facing model picker.
  void customModels;
  return [CHAT_MODEL_OPTIONS.auto];
}

export function resolveChatModelTier(
  requestedModel: unknown,
  plan: SubscriptionPlan
): ChatModelTier | null {
  void plan;
  if (requestedModel === "free") {
    return DEFAULT_CHAT_MODEL_TIER;
  }

  if (isChatModelTier(requestedModel)) {
    return requestedModel;
  }

  return null;
}

export function resolveChatProviderModel(
  tier: ChatModelTier,
  options?: {
    hasImageInput?: boolean;
  }
): string {
  const builtInTier = toBuiltInChatModelTier(tier);
  if (builtInTier) {
    const model = CHAT_MODEL_OPTIONS[builtInTier];

    if (builtInTier === "auto") {
      return model.providerModel;
    }

    if (options?.hasImageInput && model.visionProviderModel) {
      return model.visionProviderModel;
    }

    return model.providerModel;
  }

  const customModel = parseCustomChatModelId(tier);
  if (customModel) {
    return customModel.providerModel;
  }

  return CHAT_MODEL_OPTIONS[DEFAULT_CHAT_MODEL_TIER].providerModel;
}

export function resolveChatModelOption(tier: ChatModelTier): ChatModelOption {
  const builtInTier = toBuiltInChatModelTier(tier);
  if (builtInTier) {
    return CHAT_MODEL_OPTIONS[builtInTier];
  }

  const customModel = parseCustomChatModelId(tier);
  if (customModel) {
    return customModel;
  }

  return CHAT_MODEL_OPTIONS[DEFAULT_CHAT_MODEL_TIER];
}

export function resolveChatApiKeySource(
  tier: ChatModelTier
): ChatModelApiKeySource {
  return resolveChatModelOption(tier).apiKeySource;
}
