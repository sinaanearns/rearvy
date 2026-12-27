import { generateText, stepCountIs, type ToolSet } from "ai";
import type { Firestore } from "firebase-admin/firestore";

import { agentSystemPrompt, FULL_ACCESS_NATIVE_TOOLS, isMcpToolName, parseAgentReport, selectAgentToolNames } from "./agent-task";
import type { AgentGateway } from "./services-types";
import { FlowError } from "./types";

/**
 * Production wiring for the AI-worker step. It reuses the worker tool policy
 * (`selectDirectToolNames`): reading, drafting and the isolated computer, plus
 * routine writes when the owner allows them. Full access, which the owner
 * turns on per automation, adds sending and posting: Gmail and Slack, a
 * writable Composio session, and the owner's own MCP connections (Composio,
 * Zapier, n8n). Spending, deleting, the browser and the terminal are never
 * offered, because nobody is there to take over during a scheduled run.
 */

const MAX_STEPS = 20;
const MAX_OUTPUT_TOKENS = 3_000;

export function createAgentGateway(db: Firestore, userId: string, originChatId: string | null): AgentGateway {
  return {
    async run({ instructions, access, readOnly, context, timeoutMs, signal }) {
      const [{ createToolRegistry }, { resolveModelForChat }, freeCloud, { selectDirectToolNames, withNoToolsNotice }, { getNativeMissionToolRisk }, { loadOperatingProfile }, { annotateUngrounded }, { getComposioTools }] =
        await Promise.all([
          import("@/lib/ai/tools"),
          import("@/lib/ai/model-router"),
          import("@/lib/chat/free-cloud-gate"),
          import("@/lib/work/agent/agent-direct-reply"),
          import("@/lib/work/mission-policy"),
          import("@/lib/work/operating-profile"),
          import("@/lib/ai/grounding"),
          import("@/lib/ai/composio"),
        ]);

      const full = access === "full" && !readOnly;
      const registry: ToolSet = await createToolRegistry(
        { userId, adminDb: db, chatId: originChatId, isDesktopApp: false },
        {
          includeBrowserTools: false,
          includeTerminalTools: false,
          includeFLERBAITools: false,
          // The owner's own MCP connections (Composio, Zapier, n8n, ...) can send and post, so only Full access gets them.
          includeMcpTools: full,
          includeMissionOnlyTools: false,
          includeConnectorTools: true,
        }
      );
      if (full) {
        // Swap the read-only Composio session for one that can send and post.
        for (const name of Object.keys(registry)) if (name.startsWith("mcp_composio_")) delete registry[name];
        Object.assign(registry, await getComposioTools(userId, { automationWrites: true }));
      }
      const names = Object.keys(registry);
      const safe = new Set(selectDirectToolNames(names, access === "standard" ? "ask" : "full"));
      if (full) {
        for (const name of names) {
          if (isMcpToolName(name) || (FULL_ACCESS_NATIVE_TOOLS as readonly string[]).includes(name)) safe.add(name);
        }
      }
      const allowed = new Set(selectAgentToolNames([...safe], { readOnly, riskOf: getNativeMissionToolRisk }));
      // A tool that stops for a chat approval card cannot finish in an unattended run.
      const tools = Object.fromEntries(
        Object.entries(registry).filter(([name, value]) => allowed.has(name) && !(value as { needsApproval?: unknown }).needsApproval)
      ) as ToolSet;
      const profile = await loadOperatingProfile(db, userId).then((result) => result.text).catch(() => "");
      const system = agentSystemPrompt(access, readOnly, profile);
      const prompt = `${context}\n\nThe owner's instructions for this automation:\n<instructions>\n${instructions.trim()}\n</instructions>`;

      const route = (requiredCapabilities?: ["tools"]) =>
        resolveModelForChat({
          task: "chat_assistant",
          routingMode: "fast",
          requiredCapabilities,
          allowPremium: false,
          maxCostTier: "free",
          isDesktopApp: false,
        });
      let routed = await route(["tools"]);
      let usable = tools;
      if (!routed.model) {
        routed = await route();
        usable = {};
      }
      if (!routed.model) {
        throw new FlowError("ai", "No AI model is available right now. The run can be retried shortly.", { retryable: true });
      }
      // Automations draw on the same daily free budget as chat and workers.
      await freeCloud.assertFreeCloudAllowance(userId);

      const hasTools = Object.keys(usable).length > 0;
      const result = await generateText({
        model: routed.model,
        system: hasTools ? system : withNoToolsNotice(system),
        prompt,
        ...(hasTools ? { tools: usable, stopWhen: stepCountIs(MAX_STEPS) } : {}),
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        temperature: 0.3,
        abortSignal: AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]),
      });
      freeCloud.recordFreeCloudUsage(userId, result.totalUsage ?? result.usage);

      const toolsUsed = [...new Set(result.steps.flatMap((step) => step.toolCalls.map((call) => call.toolName)))];
      const text = annotateUngrounded(result.text.trim(), [
        system,
        prompt,
        ...result.steps.map((step) => JSON.stringify(step.toolResults)),
      ]).text;
      if (!text) {
        throw new FlowError(
          "ai",
          toolsUsed.length > 0
            ? `The AI worker used ${toolsUsed.slice(0, 4).join(", ")} but ran out of steps before reporting. Narrow the instructions.`
            : "The AI worker returned no report.",
          { retryable: true }
        );
      }
      const report = parseAgentReport(text);
      return { ...report, toolsUsed, model: routed.decision?.providerModel ?? null };
    },
  };
}
