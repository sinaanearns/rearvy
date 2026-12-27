import { NextRequest } from "next/server";
import { 
  streamText, 
  createUIMessageStreamResponse, 
} from "ai";
import { requireAuth } from "@/lib/firebase/middleware";
import { adminDb } from "@/lib/firebase/admin";
import { buildSystemPrompt, loadSystemPromptContext } from "@/lib/ai/system-prompt";
import { createServerLogger } from "@/lib/server-logger";
import { FreeAllowanceExhaustedError, assertFreeCloudAllowance, recordFreeCloudUsage } from "@/lib/chat/free-cloud-gate";

const log = createServerLogger("AssistantApi");

export const maxDuration = 300;

export async function POST(request: NextRequest) {
  try {
    const { user, error } = await requireAuth(request);
    if (error) {
      return error;
    }

    const { messages, model, system, temperature, topP, maxTokens, stop, seed } = await request.json();

    const userId = user.uid;

    // Maria spends the same daily free token budget as chat and the workers.
    try {
      await assertFreeCloudAllowance(userId);
    } catch (error) {
      if (error instanceof FreeAllowanceExhaustedError) {
        return Response.json({ error: error.message }, {
          status: 429,
          headers: { "Retry-After": String(Math.max(1, Math.ceil((error.resetAt - Date.now()) / 1000))) },
        });
      }
      throw error;
    }

    // Load the system prompt context
    let context;
    try {
      context = await loadSystemPromptContext({
        userId,
        projectId: null,
        adminDb,
        project: null,
        responseMode: "fast",
        query: null,
      });
    } catch (e) {
      log.warn("Failed to load system prompt context, using empty context", e);
      // Provide a minimal context to avoid breaking the buildSystemPrompt function
      context = {
        profile: undefined,
        integrations: [],
        websites: [],
        memories: [],
        knowledge: [],
        project: null,
        projectTemplateAddon: null,
      };
    }

    // Build the system prompt
    const systemPrompt = buildSystemPrompt({
      context,
      webResearchMode: "tools",
      responseMode: "fast",
      isDesktopApp: false,
      desktopToolContext: {
        hasDesktopWorkflowTools: false,
        hasBrowserTools: false,
        hasTerminalTools: false,
        hasExternalMcpTools: false,
      },
      unavailableApps: [],
    });

    const result = streamText({
      model: model ?? "auto",
      system: systemPrompt,
      messages: messages,
      temperature: temperature ?? 0.7,
      topP: topP ?? 0.9,
      maxOutputTokens: maxTokens ?? 1024,
      stopSequences: stop ?? [],
      seed: seed ?? undefined,
      onFinish: (event) => recordFreeCloudUsage(userId, event.totalUsage ?? event.usage),
    });

    return result.toUIMessageStreamResponse();
  } catch (error) {
    log.error("Assistant API error:", error);
    return new Response(JSON.stringify({ error: "Internal server error" }), { 
      status: 500, 
      headers: { "Content-Type": "application/json" } 
    });
  }
}
