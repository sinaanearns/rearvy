import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import {
  getModelRouterHealth,
  modelRuntimeHealthManager,
} from "@/lib/ai/model-router";
import {
  AI_MODEL_CATALOG,
  MODEL_TASK_ROUTING_POLICY,
} from "@/lib/ai/model-catalog";

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const desktopHeader = request.headers.get("x-rearvy-desktop") || "";
  const isDesktopApp =
    desktopHeader === "1" || desktopHeader.toLowerCase() === "true";
  const providers = await getModelRouterHealth({
    isDesktopApp,
  });

  return NextResponse.json({
    ok: true,
    freeFirst: true,
    eventDriven: true,
    checkedAt: new Date().toISOString(),
    assignments: Object.entries(MODEL_TASK_ROUTING_POLICY).map(
      ([task, policy]) => ({
        task,
        situation: policy.situation,
        primaryModel: policy.modelCandidates[0],
        fallbackModels: policy.modelCandidates.slice(1),
        manualAlternatives: policy.manualAlternatives ?? [],
        envVar: policy.envVar,
      })
    ),
    models: AI_MODEL_CATALOG.map((model) => {
      const runtimeHealth = modelRuntimeHealthManager.get(
        model.provider,
        model.id
      );
      return {
        ...model,
        runtimeStatus: runtimeHealth?.status ?? "unchecked",
        runtimeCheckedAt: runtimeHealth?.checkedAt ?? null,
      };
    }),
    providers: providers.map((provider) => ({
      id: provider.id,
      name: provider.name,
      defaultModel: provider.defaultModel,
      taskModels: provider.taskModels ?? {},
      taskModelCandidates: provider.taskModelCandidates ?? {},
      visionModel: provider.visionModel ?? null,
      capabilities: provider.capabilities,
      costTier: provider.costTier,
      configured: provider.configured,
      enabled: provider.enabled,
      configuration: provider.configured ? "configured" : "missing",
      health: provider.health
        ? {
            ...provider.health,
            reason: provider.configured
              ? "Provider is configured."
              : "Provider is not configured.",
          }
        : provider.health,
    })),
  });
}
