import type { NextRequest } from "next/server";

import { requireRearvyApiKey } from "@/lib/developer/api-auth";
import {
  apiCreditBalanceHeaders,
  runMeteredApiWork,
} from "@/lib/developer/api-credit-guard";
import { parseToolExecutionRequest } from "@/lib/developer/public-api-contracts";
import {
  publicApiErrorResponse,
  publicApiJson,
  readPublicApiJson,
} from "@/lib/developer/public-api-response";
import { getPublicApiToolWorkBudgetMicrousd } from "@/lib/developer/public-api-tool-policy";
import { executePublicApiTool } from "@/lib/developer/public-api-tools";
import { adminDb } from "@/lib/firebase/admin";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("RearvyApiToolExecution");

export async function POST(request: NextRequest) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "tools",
    rateLimitBucket: "inference",
  });
  if (auth.error) return auth.error;
  const { apiKey, rateLimit, requestId } = auth;

  const startMs = Date.now();

  try {
    const parsed = parseToolExecutionRequest(await readPublicApiJson(request));

    // Tools that do paid work (web search, nested model calls, embeddings)
    // hold their ceiling and are charged exactly what they did. Other tools
    // hold nothing, and any paid call they attempted would be refused.
    const metered = await runMeteredApiWork({
      userId: apiKey.userId,
      apiKeyId: apiKey.id,
      endpoint: "/api/v1/tools/execute",
      requestId,
      budgetMicrousd: getPublicApiToolWorkBudgetMicrousd(parsed.toolName, parsed.arguments),
      rateLimit,
      work: (usageMeter) =>
        executePublicApiTool({
          userId: apiKey.userId,
          db: adminDb,
          toolName: parsed.toolName,
          arguments: parsed.arguments,
          usageMeter,
        }),
    });
    if (!metered.ok) return metered.response;
    const result = metered.value;

    return publicApiJson(
      {
        object: "tool.result",
        ...result,
        usage: {
          web_searches: metered.usageMeter.summary().web_searches,
          charged_microusd: metered.usageMeter.totalMicrousd,
        },
      },
      {
        rateLimit,
        requestId,
        headers: metered.balance ? apiCreditBalanceHeaders(metered.balance) : undefined,
      }
    );
  } catch (error) {
    return publicApiErrorResponse(error, "Failed to execute the tool.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Direct tool execution failed (${requestId}):`, cause),
    });
  }
}
