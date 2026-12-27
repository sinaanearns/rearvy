import { APP_NAME } from "@/lib/utils/constants";
import type { ChatModelTier } from "@/lib/ai/models";
import type { AIProviderTask } from "@/lib/ai/model-catalog";
import { REARVY_API_KEY_ISSUER, REARVY_API_KEY_NAME } from "./rearvy-api-key";

/**
 * The models the Rearvy API exposes. These are Rearvy's own model names — the
 * serving stack behind them is an implementation detail and is deliberately not
 * part of the public surface. Callers address Rearvy; Rearvy routes.
 */
export type PublicModel = {
  id: string;
  name: string;
  description: string;
  owned_by: typeof REARVY_API_KEY_ISSUER;
  /** Internal chat tier this maps onto. Never serialized to clients. */
  tier: ChatModelTier;
  /** Routing hint used when the tier is `auto`. */
  task: AIProviderTask;
  capabilities: string[];
};

export const REARVY_PUBLIC_MODEL_ID = "rearvy" as const;

export const PUBLIC_MODELS: PublicModel[] = [
  {
    id: REARVY_PUBLIC_MODEL_ID,
    name: APP_NAME,
    description: `${APP_NAME} is the unified model for chat, reasoning, tools, vision, retrieval, and image generation.`,
    owned_by: REARVY_API_KEY_ISSUER,
    tier: "auto",
    task: "chat_assistant",
    capabilities: [
      "chat",
      "tools",
      "reasoning",
      "vision",
      "embeddings",
      "retrieval",
      "image_generation",
    ],
  },
];

export const DEFAULT_PUBLIC_MODEL = PUBLIC_MODELS[0];

/** The shape returned by `GET /api/v1/models` — no internal routing fields. */
export function serializePublicModel(model: PublicModel) {
  return {
    id: model.id,
    name: model.name,
    description: model.description,
    owned_by: model.owned_by,
    capabilities: model.capabilities,
  };
}

export const PUBLIC_API_MODEL_CATALOG = [
  { ...serializePublicModel(PUBLIC_MODELS[0]), type: "chat" },
] as const;

const LEGACY_PUBLIC_MODEL_ALIASES = new Set([
  "rearvy-auto",
  "rearvy-general",
  "rearvy-expert",
  "auto",
  "general",
  "expert",
]);

export type ResolvedPublicModel = {
  model: PublicModel;
  /** True when the caller asked for a model we do not serve. */
  substituted: boolean;
  notice: string | null;
};

/**
 * Maps a requested model id onto a Rearvy model.
 *
 * A caller who asks for another vendor's model name — or invents one — does not
 * get an error and does not get that vendor. They get a Rearvy model, plus a
 * notice saying so, because the {@link REARVY_API_KEY_NAME} only ever addresses
 * Rearvy.
 */
export function resolvePublicModel(requested: unknown): ResolvedPublicModel {
  if (typeof requested !== "string" || !requested.trim()) {
    return { model: DEFAULT_PUBLIC_MODEL, substituted: false, notice: null };
  }

  const normalized = requested.trim().toLowerCase();
  const exact = PUBLIC_MODELS.find((model) => model.id === normalized);
  if (exact) {
    return { model: exact, substituted: false, notice: null };
  }

  if (LEGACY_PUBLIC_MODEL_ALIASES.has(normalized)) {
    return { model: DEFAULT_PUBLIC_MODEL, substituted: true, notice: null };
  }

  // Keep the internal automatic tier as a compatibility alias without
  // exposing any provider or specialist names in the public catalog.
  const aliased = PUBLIC_MODELS.find(
    (model) =>
      model.tier === normalized ||
      model.id.replace("rearvy-", "") === normalized ||
      model.name.toLowerCase() === normalized
  );
  if (aliased) {
    return { model: aliased, substituted: false, notice: null };
  }

  // Anything else is another vendor's name or a typo. Serve Rearvy, say so.
  return {
    model: DEFAULT_PUBLIC_MODEL,
    substituted: true,
    notice:
      `"${requested.trim().slice(0, 80)}" is not a ${APP_NAME} model. The ${REARVY_API_KEY_NAME} serves ` +
      `${APP_NAME} only, so this request was answered by ${DEFAULT_PUBLIC_MODEL.name}. ` +
      `Call GET /api/v1/models for the full list.`,
  };
}
