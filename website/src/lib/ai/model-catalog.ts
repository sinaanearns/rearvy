export const AI_PROVIDER_TASKS = [
  "chat_assistant",
  "summary",
  "email_draft",
  "memory_tagging",
  "analytics_explanation",
  "research_synthesis",
  "content_creation",
  "deep_business_reasoning",
  "json_classification",
  "route_selection",
  "workflow_reasoning",
  "coding",
  "screen_analysis",
] as const;

export type AIProviderTask = (typeof AI_PROVIDER_TASKS)[number];

export const NVIDIA_MODEL_IDS = {
  qwen4: "qwen/qwen4-35b-a3b",
  kimiK2_6: "moonshotai/kimi-k2.6",
  glm5_2: "z-ai/glm-5.2",
  glm5_1: "z-ai/glm-5.1",
  step3_7Flash: "stepfun-ai/step-3.7-flash",
  deepSeekV4Pro: "deepseek-ai/deepseek-v4-pro",
  gemma4_31B: "google/gemma-4-31b-it",
  llama3_2Vision: "meta/llama-3.2-11b-vision-instruct",
  nemotronOmni: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
  nemotronLightning: "nvidia/nemotron-3.5-lightning-30b-a3b",
  nemotronSuper: "nvidia/nemotron-3-super-120b-a12b",
  nemotronUltra: "nvidia/nemotron-3-ultra-550b-a55b",
  nemotronEmbed: "nvidia/nemotron-3.5-embed-1b",
  nemotronOcr: "nvidia/nemotron-ocr-v2",
} as const;

export type ModelSelectionMode =
  | "automatic"
  | "manual"
  | "fallback_only"
  | "deprecated";

export type ModelCatalogEntry = {
  id: string;
  fullName: string;
  provider: "nvidia" | "mistral" | "openrouter";
  selectionMode: ModelSelectionMode;
  inputModalities: readonly (
    | "text"
    | "image"
    | "video"
    | "audio"
    | "embedding"
  )[];
  routeTasks: readonly AIProviderTask[];
  bestFor: readonly string[];
  note: string;
};

/**
 * Canonical inventory for models that Rearvy can address. `selectionMode`
 * deliberately separates catalog presence from automatic production use.
 */
export const AI_MODEL_CATALOG = [
  {
    id: NVIDIA_MODEL_IDS.qwen4,
    fullName: "Qwen4 35B A3B",
    provider: "nvidia",
    selectionMode: "automatic",
    inputModalities: ["text", "image"],
    routeTasks: ["route_selection", "json_classification", "workflow_reasoning", "coding", "screen_analysis"],
    bestFor: ["structured output", "tool calls", "coding"],
    note: "Execution specialist and secondary vision model.",
  },
  {
    id: NVIDIA_MODEL_IDS.nemotronLightning,
    fullName: "NVIDIA Nemotron 3.5 Lightning 30B A3B",
    provider: "nvidia",
    selectionMode: "automatic",
    inputModalities: ["text"],
    routeTasks: [
      "chat_assistant",
      "summary",
      "email_draft",
      "analytics_explanation",
      "content_creation",
    ],
    bestFor: ["fast chat", "summaries", "drafting", "everyday analysis"],
    note: "The fast default for routine text work.",
  },
  {
    id: NVIDIA_MODEL_IDS.step3_7Flash,
    fullName: "StepFun Step 3.7 Flash",
    provider: "nvidia",
    selectionMode: "deprecated",
    inputModalities: ["text", "image"],
    routeTasks: [
      "route_selection",
      "json_classification",
      "memory_tagging",
    ],
    bestFor: ["structured JSON", "classification", "fast routing"],
    note: "NVIDIA retired this endpoint on 2026-08-28. Retained only to recognize saved configuration; never route automatically.",
  },
  {
    id: NVIDIA_MODEL_IDS.nemotronSuper,
    fullName: "NVIDIA Nemotron 3 Super 120B A12B",
    provider: "nvidia",
    selectionMode: "deprecated",
    inputModalities: ["text"],
    routeTasks: ["workflow_reasoning"],
    bestFor: ["agent planning", "tool orchestration", "multi-step workflows"],
    note: "Legacy identifier only. Excluded from automatic NVIDIA routing.",
  },
  {
    id: NVIDIA_MODEL_IDS.nemotronUltra,
    fullName: "NVIDIA Nemotron 3 Ultra 550B A55B",
    provider: "nvidia",
    selectionMode: "automatic",
    inputModalities: ["text"],
    routeTasks: ["deep_business_reasoning", "research_synthesis"],
    bestFor: ["deep reasoning", "research synthesis", "complex tradeoffs"],
    note: "Reserved for difficult, quality-sensitive reasoning.",
  },
  {
    id: NVIDIA_MODEL_IDS.nemotronOmni,
    fullName: "NVIDIA Nemotron 3 Nano Omni 30B A3B Reasoning",
    provider: "nvidia",
    selectionMode: "automatic",
    inputModalities: ["text", "image", "video", "audio"],
    routeTasks: ["screen_analysis"],
    bestFor: ["screenshots", "documents", "image, video, and audio understanding"],
    note: "The default omni-modal perception model.",
  },
  {
    id: NVIDIA_MODEL_IDS.gemma4_31B,
    fullName: "Google Gemma 4 31B Instruct",
    provider: "nvidia",
    selectionMode: "deprecated",
    inputModalities: ["text"],
    routeTasks: ["chat_assistant", "content_creation"],
    bestFor: ["general writing", "balanced instruction following"],
    note: "Legacy identifier only. Excluded from automatic NVIDIA routing.",
  },
  {
    id: NVIDIA_MODEL_IDS.kimiK2_6,
    fullName: "Moonshot AI Kimi K2.6",
    provider: "nvidia",
    selectionMode: "deprecated",
    inputModalities: ["text", "image", "video"],
    routeTasks: ["research_synthesis", "workflow_reasoning"],
    bestFor: ["long-context work", "multimodal research", "long-horizon agents"],
    note: "Legacy identifier only. Excluded from automatic NVIDIA routing.",
  },
  {
    id: NVIDIA_MODEL_IDS.llama3_2Vision,
    fullName: "Meta Llama 3.2 11B Vision Instruct",
    provider: "nvidia",
    selectionMode: "deprecated",
    inputModalities: ["text", "image"],
    routeTasks: ["screen_analysis"],
    bestFor: ["basic image understanding"],
    note: "Legacy identifier only. Excluded from automatic NVIDIA routing.",
  },
  {
    id: NVIDIA_MODEL_IDS.glm5_2,
    fullName: "Z.ai GLM 5.2",
    provider: "nvidia",
    selectionMode: "deprecated",
    inputModalities: ["text"],
    routeTasks: ["workflow_reasoning", "deep_business_reasoning"],
    bestFor: ["long-horizon reasoning", "tool use"],
    note: "The NVIDIA free endpoint is deprecated; partner or self-hosted deployment is required.",
  },
  {
    id: NVIDIA_MODEL_IDS.glm5_1,
    fullName: "Z.ai GLM 5.1",
    provider: "nvidia",
    selectionMode: "deprecated",
    inputModalities: ["text"],
    routeTasks: ["deep_business_reasoning"],
    bestFor: ["legacy saved model selections"],
    note: "Retained only for backward compatibility.",
  },
  {
    id: NVIDIA_MODEL_IDS.deepSeekV4Pro,
    fullName: "DeepSeek V4 Pro",
    provider: "nvidia",
    selectionMode: "deprecated",
    inputModalities: ["text"],
    routeTasks: ["deep_business_reasoning"],
    bestFor: ["legacy saved model selections"],
    note: "Retained only for backward compatibility with saved settings.",
  },
  {
    id: NVIDIA_MODEL_IDS.nemotronEmbed,
    fullName: "NVIDIA Nemotron 3.5 Embed 1B",
    provider: "nvidia",
    selectionMode: "automatic",
    inputModalities: ["text", "embedding"],
    routeTasks: [],
    bestFor: ["semantic search", "RAG", "memory retrieval"],
    note: "Used by the embedding pipeline rather than chat routing.",
  },
  {
    id: NVIDIA_MODEL_IDS.nemotronOcr,
    fullName: "NVIDIA Nemotron OCR v2",
    provider: "nvidia",
    selectionMode: "manual",
    inputModalities: ["image"],
    routeTasks: [],
    bestFor: ["OCR", "table extraction", "document ingestion"],
    note: "Requires a compatible hosted or self-hosted NIM inference URL.",
  },
  {
    id: "mistral-small-latest",
    fullName: "Mistral Small Latest",
    provider: "mistral",
    selectionMode: "fallback_only",
    inputModalities: ["text"],
    routeTasks: AI_PROVIDER_TASKS.filter((task) => task !== "screen_analysis"),
    bestFor: ["provider fallback", "general text", "structured output"],
    note: "Used when the preferred NVIDIA model is unavailable.",
  },
  {
    id: "nvidia/nemotron-3.5-lightning:free",
    fullName: "NVIDIA Nemotron 3.5 Lightning (OpenRouter Free)",
    provider: "openrouter",
    selectionMode: "fallback_only",
    inputModalities: ["text"],
    routeTasks: [
      "chat_assistant",
      "summary",
      "email_draft",
      "analytics_explanation",
      "content_creation",
    ],
    bestFor: ["openrouter free fallback", "fast chat", "summaries"],
    note: "Strictly routed via OpenRouter free tier.",
  },
  {
    id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
    fullName: "NVIDIA Nemotron 3 Nano Omni (OpenRouter Free Vision)",
    provider: "openrouter",
    selectionMode: "fallback_only",
    inputModalities: ["text", "image"],
    routeTasks: ["screen_analysis"],
    bestFor: ["openrouter free vision", "screenshots", "image analysis"],
    note: "Strictly routed via OpenRouter free tier for multimodal vision.",
  },
] as const satisfies readonly ModelCatalogEntry[];

export type ModelTaskRoutingPolicy = {
  situation: string;
  envVar: string;
  modelCandidates: readonly string[];
  manualAlternatives?: readonly string[];
};

export const MODEL_TASK_ROUTING_POLICY: Record<
  AIProviderTask,
  ModelTaskRoutingPolicy
> = {
  chat_assistant: {
    situation: "Everyday questions and general assistance",
    envVar: "NVIDIA_CHAT_MODEL",
    modelCandidates: [
      NVIDIA_MODEL_IDS.nemotronLightning,
      NVIDIA_MODEL_IDS.qwen4,
    ],
  },
  summary: {
    situation: "Summaries, recaps, and compression",
    envVar: "NVIDIA_SUMMARY_MODEL",
    modelCandidates: [
      NVIDIA_MODEL_IDS.nemotronLightning,
      NVIDIA_MODEL_IDS.qwen4,
    ],
  },
  email_draft: {
    situation: "Drafting replies, emails, and concise messages",
    envVar: "NVIDIA_EMAIL_MODEL",
    modelCandidates: [
      NVIDIA_MODEL_IDS.nemotronLightning,
      NVIDIA_MODEL_IDS.qwen4,
    ],
  },
  memory_tagging: {
    situation: "Structured memory labels and metadata",
    envVar: "NVIDIA_MEMORY_MODEL",
    modelCandidates: [
      NVIDIA_MODEL_IDS.nemotronLightning,
      NVIDIA_MODEL_IDS.qwen4,
    ],
  },
  analytics_explanation: {
    situation: "Metrics, trends, cohorts, and analytical explanations",
    envVar: "NVIDIA_ANALYTICS_MODEL",
    modelCandidates: [
      NVIDIA_MODEL_IDS.nemotronLightning,
      NVIDIA_MODEL_IDS.qwen4,
      NVIDIA_MODEL_IDS.nemotronUltra,
    ],
  },
  research_synthesis: {
    situation: "Multi-source research, fact checking, and long-context synthesis",
    envVar: "NVIDIA_RESEARCH_MODEL",
    modelCandidates: [
      NVIDIA_MODEL_IDS.nemotronUltra,
      NVIDIA_MODEL_IDS.qwen4,
    ],
  },
  content_creation: {
    situation: "Scripts, articles, posts, and polished creative drafts",
    envVar: "NVIDIA_CONTENT_MODEL",
    modelCandidates: [
      NVIDIA_MODEL_IDS.nemotronLightning,
      NVIDIA_MODEL_IDS.qwen4,
    ],
  },
  deep_business_reasoning: {
    situation: "Complex strategy, forecasting, audits, and difficult tradeoffs",
    envVar: "NVIDIA_REASONING_MODEL",
    modelCandidates: [
      NVIDIA_MODEL_IDS.nemotronUltra,
      NVIDIA_MODEL_IDS.qwen4,
    ],
  },
  json_classification: {
    situation: "Validated JSON extraction and classification",
    envVar: "NVIDIA_JSON_MODEL",
    modelCandidates: [
      NVIDIA_MODEL_IDS.qwen4,
      NVIDIA_MODEL_IDS.nemotronLightning,
    ],
  },
  route_selection: {
    situation: "Fast task classification for the model router",
    envVar: "NVIDIA_ROUTER_MODEL",
    modelCandidates: [
      NVIDIA_MODEL_IDS.qwen4,
      NVIDIA_MODEL_IDS.nemotronLightning,
    ],
  },
  coding: {
    situation: "Writing, debugging, and reviewing software",
    envVar: "NVIDIA_CODING_MODEL",
    modelCandidates: [NVIDIA_MODEL_IDS.qwen4, NVIDIA_MODEL_IDS.nemotronLightning],
  },
  workflow_reasoning: {
    situation: "Agent plans, automation, tool use, and multi-step execution",
    envVar: "NVIDIA_WORKFLOW_MODEL",
    modelCandidates: [
      NVIDIA_MODEL_IDS.qwen4,
      NVIDIA_MODEL_IDS.nemotronUltra,
      NVIDIA_MODEL_IDS.nemotronLightning,
    ],
  },
  screen_analysis: {
    situation: "Screenshots, images, documents, video, and audio understanding",
    envVar: "NVIDIA_VISION_MODEL",
    modelCandidates: [
      NVIDIA_MODEL_IDS.nemotronOmni,
      NVIDIA_MODEL_IDS.qwen4,
    ],
  },
};

export function getModelCatalogEntry(modelId: string) {
  return AI_MODEL_CATALOG.find((entry) => entry.id === modelId) ?? null;
}

export function getTaskModelCandidates(task: AIProviderTask): string[] {
  return MODEL_TASK_ROUTING_POLICY[task].modelCandidates.filter(
    modelId => getModelCatalogEntry(modelId)?.selectionMode !== "deprecated",
  );
}
