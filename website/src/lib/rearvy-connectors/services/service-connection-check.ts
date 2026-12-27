import { randomBytes } from "crypto";
import type { ServiceDefinition } from "@/lib/business-listings/setup-package";
import {
  requestServiceHealth,
  requestServicePreflight,
  type ServiceTarget,
} from "./service-client";
import { verifyPreflight, type ServiceFailure } from "./service-contract";

/**
 * Rearvy's check that a service is live and implements the contract it
 * declared. It passes only when:
 *
 * - `health` answers, over the signed transport, and lists every declared tool;
 * - a request with a forged signature is refused with 401/403;
 * - a request with a wrong API key is refused with 401/403;
 * - every tool's `preflight` answers for a fresh account, and what it reports
 *   (plan, access, cost unit, quote) agrees with the declared pricing.
 *
 * The forged requests matter: an endpoint that answers them would accept
 * calls from anyone, and Rearvy would be relaying its users' requests into a
 * service that authenticates nothing.
 */

export const CONNECTION_CHECK_USER_ID = "__rearvy_connection_check__";

/** Enough to cover real services without letting one check fan out unbounded. */
const MAX_PREFLIGHT_TOOLS = 25;

export interface ConnectionCheckReport {
  status: "passed" | "failed";
  errors: string[];
  warnings: string[];
  latencyMs: number | null;
}

function describeFailure(failure: ServiceFailure) {
  const status = failure.httpStatus ? ` (HTTP ${failure.httpStatus})` : "";
  const code = failure.code ? ` [${failure.code}]` : "";
  const detail = failure.serviceMessage ? `: ${failure.serviceMessage}` : "";
  return `${failure.message}${status}${code}${detail}`;
}

function forgedSecret(secret: string) {
  // A different secret of the same shape, so only the HMAC is wrong.
  return randomBytes(Math.max(32, Math.ceil(secret.length / 2))).toString("hex");
}

export async function runServiceConnectionCheck(input: {
  target: ServiceTarget;
  definition: Pick<ServiceDefinition, "tools" | "plans" | "toolPricing">;
  checkUserRef: string;
}): Promise<ConnectionCheckReport> {
  const errors: string[] = [];
  const warnings: string[] = [];

  const health = await requestServiceHealth(input.target);
  if (!health.ok) {
    return {
      status: "failed",
      errors: [`The health check failed: ${describeFailure(health.failure)}`],
      warnings,
      latencyMs: health.latencyMs,
    };
  }

  const declared = input.definition.tools.map((tool) => tool.id);
  const reported = new Set(health.value.tools);
  const missing = declared.filter((id) => !reported.has(id));
  if (missing.length > 0) {
    errors.push(`The endpoint's health check does not list these declared tools: ${missing.join(", ")}.`);
  }
  const undeclared = health.value.tools.filter((id) => !declared.includes(id));
  if (undeclared.length > 0) {
    warnings.push(
      `The endpoint reports tools the package does not declare, which Rearvy will not call: ${undeclared.slice(0, 10).join(", ")}.`
    );
  }

  const [forgedSignature, wrongKey] = await Promise.all([
    requestServiceHealth({ ...input.target, signingSecret: forgedSecret(input.target.signingSecret) }),
    requestServiceHealth({ ...input.target, apiKey: `rk_check_${randomBytes(16).toString("hex")}` }),
  ]);
  if (forgedSignature.ok) {
    errors.push("The endpoint accepted a request with an invalid X-Rearvy-Signature. It must verify the signature and answer 401.");
  } else if (forgedSignature.failure.kind !== "auth_failed") {
    errors.push(
      `A request with an invalid signature must be refused with 401, but the endpoint answered: ${describeFailure(forgedSignature.failure)}`
    );
  }
  if (wrongKey.ok) {
    errors.push("The endpoint accepted a request with the wrong API key. It must check the key and answer 401.");
  } else if (wrongKey.failure.kind !== "auth_failed") {
    errors.push(
      `A request with the wrong API key must be refused with 401, but the endpoint answered: ${describeFailure(wrongKey.failure)}`
    );
  }

  const tools = input.definition.tools.slice(0, MAX_PREFLIGHT_TOOLS);
  if (input.definition.tools.length > MAX_PREFLIGHT_TOOLS) {
    warnings.push(`Only the first ${MAX_PREFLIGHT_TOOLS} tools were preflighted.`);
  }
  const preflights = await Promise.all(
    tools.map(async (tool) => ({
      tool,
      outcome: await requestServicePreflight(input.target, {
        toolId: tool.id,
        arguments: {},
        userRef: input.checkUserRef,
      }),
    }))
  );
  for (const { tool, outcome } of preflights) {
    if (!outcome.ok) {
      errors.push(
        outcome.failure.kind === "invalid_request"
          ? `Preflight for ${tool.name} refused empty arguments. Preflight must accept {} or partial arguments.`
          : `Preflight for ${tool.name} failed: ${describeFailure(outcome.failure)}`
      );
      continue;
    }
    const verified = verifyPreflight({
      preflight: outcome.value,
      definition: input.definition,
      toolId: tool.id,
    });
    if (!verified.ok) {
      errors.push(`Preflight for ${tool.name} ${verified.reason}.`);
    }
  }

  return {
    status: errors.length === 0 ? "passed" : "failed",
    errors,
    warnings,
    latencyMs: health.latencyMs,
  };
}
