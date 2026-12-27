import type { NextRequest } from "next/server";

import { requireRearvyApiKey } from "@/lib/developer/api-auth";
import {
  apiCreditBalanceHeaders,
  insufficientApiCreditsResponse,
  releaseReservedApiCredits,
  settleFixedApiCredits,
} from "@/lib/developer/api-credit-guard";
import {
  reserveApiCredits,
  type ApiCreditReservation,
} from "@/lib/developer/api-credit-store";
import { API_CREDIT_IMAGE_GENERATION_MICRODOLLARS } from "@/lib/developer/api-credit-policy";
import {
  parseImageGenerationRequest,
  parseNvidiaImageResponse,
} from "@/lib/developer/public-api-contracts";
import {
  publicApiErrorResponse,
  publicApiJson,
  readPublicApiJson,
} from "@/lib/developer/public-api-response";
import { REARVY_API_KEY_ISSUER } from "@/lib/developer/rearvy-api-key";
import { createServerLogger } from "@/lib/server-logger";

export const maxDuration = 180;

const log = createServerLogger("RearvyApiImages");
const DEFAULT_IMAGE_URL =
  "https://ai.api.nvidia.com/v1/genai/stabilityai/stable-diffusion-3-medium";

export async function POST(request: NextRequest) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "images",
    rateLimitBucket: "inference",
  });
  if (auth.error) return auth.error;
  const { rateLimit, requestId } = auth;
  let reservation: ApiCreditReservation | null = null;

  try {
    const parsed = parseImageGenerationRequest(await readPublicApiJson(request));
    const apiKey = process.env.NVIDIA_IMAGE_API_KEY || process.env.NVIDIA_API_KEY || "";
    if (!apiKey) {
      return publicApiJson(
        {
          error: {
            type: "service_unavailable",
            message: "Rearvy image generation is not configured on this deployment.",
          },
        },
        { status: 503, rateLimit, requestId }
      );
    }

    const creditReservation = await reserveApiCredits({
      userId: auth.apiKey.userId,
      apiKeyId: auth.apiKey.id,
      endpoint: "/api/v1/images/generations",
      requestId,
      amountMicrousd: API_CREDIT_IMAGE_GENERATION_MICRODOLLARS,
    });
    if (!creditReservation.ok) {
      return insufficientApiCreditsResponse({
        result: creditReservation,
        rateLimit,
        requestId,
      });
    }
    const activeReservation = creditReservation.reservation;
    reservation = activeReservation;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120_000);
    let response: Response;
    try {
      response = await fetch(process.env.NVIDIA_IMAGE_GENERATION_URL || DEFAULT_IMAGE_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          mode: "text-to-image",
          model: "sd3",
          prompt: parsed.prompt,
          negative_prompt: parsed.negativePrompt || "",
          aspect_ratio: parsed.aspectRatio,
          cfg_scale: parsed.cfgScale,
          seed: parsed.seed,
          steps: parsed.steps,
          output_format: "jpeg",
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      await releaseReservedApiCredits({
        userId: auth.apiKey.userId,
        reservation: activeReservation,
      });
      reservation = null;
      log.warn(`Image provider returned HTTP ${response.status}.`);
      return publicApiJson(
        {
          error: {
            type: "provider_unavailable",
            message: "Rearvy could not generate the image right now.",
          },
        },
        { status: response.status === 429 ? 429 : 503, rateLimit, requestId }
      );
    }

    const images = parseNvidiaImageResponse(await response.json());
    const creditBalance = await settleFixedApiCredits({
      userId: auth.apiKey.userId,
      reservation: activeReservation,
      usage: { images: Math.min(images.length, 1) },
    });
    reservation = null;
    return publicApiJson(
      {
        created: Math.floor(Date.now() / 1_000),
        model: "rearvy",
        owned_by: REARVY_API_KEY_ISSUER,
        data: images.slice(0, 1).map((image) => ({
          b64_json: image.b64Json,
          revised_prompt: parsed.prompt,
          seed: image.seed,
        })),
      },
      {
        rateLimit,
        requestId,
        headers: apiCreditBalanceHeaders(creditBalance),
      }
    );
  } catch (error) {
    try {
      await releaseReservedApiCredits({
        userId: auth.apiKey.userId,
        reservation,
      });
    } catch (releaseError) {
      log.error(`Failed to release API credits (${requestId}):`, releaseError);
    }
    return publicApiErrorResponse(error, "Failed to generate the image.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Image generation failed (${requestId}):`, cause),
    });
  }
}
