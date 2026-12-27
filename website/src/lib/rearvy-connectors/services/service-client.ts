import { randomUUID } from "crypto";
import type { z } from "zod";
import { SERVICE_CONTRACT_VERSION } from "@/lib/business-listings/setup-package";
import { assertPublicHttpsEndpoint, sendSignedConnectorRequest } from "../webhook-executor";
import {
  classifyServiceHttpFailure,
  classifyServiceTransportFailure,
  serviceFailure,
  serviceHealthResponseSchema,
  serviceIdempotencyKey,
  serviceInvokeResponseSchema,
  serviceLinkStartResponseSchema,
  serviceLinkStatusResponseSchema,
  servicePreflightResponseSchema,
  serviceStatusResponseSchema,
  type ServiceCostAmount,
  type ServiceFailure,
  type ServiceRequest,
} from "./service-contract";

/**
 * Signed calls to a service registered through a setup package. Each
 * operation returns either a schema-validated answer or a classified failure;
 * nothing here throws for a service misbehaving, so callers can always tell a
 * payment problem from a limit, an outage, bad credentials, or an uncertain
 * outcome.
 */

export interface ServiceTarget {
  serviceId: string;
  serviceName: string;
  url: URL;
  authHeader: string;
  authScheme: string | null;
  apiKey: string;
  signingSecret: string;
  timeoutMs?: number;
}

export interface ServiceEndpointConfig extends Omit<ServiceTarget, "url"> {
  endpointUrl: string;
}

export type ServiceCallOutcome<T> =
  | { ok: true; value: T; latencyMs: number }
  | { ok: false; failure: ServiceFailure; latencyMs: number };

/** Preflights are on the chat's critical path, so they get a tighter budget. */
export const SERVICE_PREFLIGHT_TIMEOUT_MS = 8_000;

export function serviceAuthorizationValue(scheme: string | null, apiKey: string) {
  return scheme ? `${scheme} ${apiKey}` : apiKey;
}

/**
 * Applies the SSRF guard to a stored endpoint. The URL was validated as HTTPS
 * at import, but the hostname's DNS can change at any time afterwards.
 */
export async function resolveServiceTarget(
  config: ServiceEndpointConfig
): Promise<{ ok: true; target: ServiceTarget } | { ok: false; failure: ServiceFailure }> {
  const verdict = await assertPublicHttpsEndpoint(config.endpointUrl);
  if (!verdict.ok) {
    return {
      ok: false,
      failure: serviceFailure("unavailable", config.serviceName, {
        code: "endpoint_refused",
        serviceMessage: verdict.reason,
      }),
    };
  }
  const { endpointUrl: _endpointUrl, ...rest } = config;
  return { ok: true, target: { ...rest, url: verdict.url } };
}

/**
 * One signed request and its classification. Performs no policy checks: the
 * target must come from `resolveServiceTarget` (tests call it against a local
 * server directly, the same way the webhook wire-contract tests do).
 */
export async function performServiceOperation<Schema extends z.ZodType>(
  target: ServiceTarget,
  request: ServiceRequest,
  schema: Schema
): Promise<ServiceCallOutcome<z.output<Schema>>> {
  const startedAt = Date.now();
  const elapsed = () => Date.now() - startedAt;

  let response: Awaited<ReturnType<typeof sendSignedConnectorRequest>>;
  try {
    response = await sendSignedConnectorRequest({
      url: target.url,
      signingSecret: target.signingSecret,
      authorization: {
        header: target.authHeader,
        value: serviceAuthorizationValue(target.authScheme, target.apiKey),
      },
      idempotencyKey: serviceIdempotencyKey(request),
      body: JSON.stringify(request),
      timeoutMs: target.timeoutMs,
    });
  } catch (error) {
    return {
      ok: false,
      failure: classifyServiceTransportFailure({
        operation: request.operation,
        serviceName: target.serviceName,
        error,
      }),
      latencyMs: elapsed(),
    };
  }

  if (response.status < 200 || response.status >= 300) {
    return {
      ok: false,
      failure: classifyServiceHttpFailure({
        operation: request.operation,
        serviceName: target.serviceName,
        status: response.status,
        retryAfterHeader: response.headers.get("retry-after"),
        bodyText: response.text,
      }),
      latencyMs: elapsed(),
    };
  }

  // A 2xx the contract cannot read: an invoke may still have run, so its
  // outcome is uncertain; any other operation simply did not answer properly.
  const unreadable = () =>
    serviceFailure(request.operation === "invoke" ? "uncertain" : "contract_violation", target.serviceName, {
      code: "malformed_response",
      httpStatus: response.status,
    });

  let json: unknown;
  try {
    json = response.text ? JSON.parse(response.text) : null;
  } catch {
    return { ok: false, failure: unreadable(), latencyMs: elapsed() };
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    return { ok: false, failure: unreadable(), latencyMs: elapsed() };
  }

  return { ok: true, value: parsed.data, latencyMs: elapsed() };
}

function base(target: ServiceTarget) {
  return {
    contract: SERVICE_CONTRACT_VERSION,
    service_id: target.serviceId,
    request_id: randomUUID(),
  };
}

export function requestServiceHealth(target: ServiceTarget) {
  return performServiceOperation(
    target,
    { ...base(target), operation: "health" },
    serviceHealthResponseSchema
  );
}

export function requestServicePreflight(
  target: ServiceTarget,
  input: { toolId: string; arguments: Record<string, unknown>; userRef: string }
) {
  return performServiceOperation(
    { ...target, timeoutMs: target.timeoutMs ?? SERVICE_PREFLIGHT_TIMEOUT_MS },
    {
      ...base(target),
      operation: "preflight",
      tool_id: input.toolId,
      arguments: input.arguments,
      rearvy_user_ref: input.userRef,
    },
    servicePreflightResponseSchema
  );
}

export function requestServiceInvoke(
  target: ServiceTarget,
  input: {
    toolId: string;
    arguments: Record<string, unknown>;
    userRef: string;
    invocationId: string;
    quote: { id: string; maxCost: ServiceCostAmount } | null;
  }
) {
  return performServiceOperation(
    target,
    {
      ...base(target),
      operation: "invoke",
      tool_id: input.toolId,
      arguments: input.arguments,
      rearvy_user_ref: input.userRef,
      invocation_id: input.invocationId,
      ...(input.quote ? { quote_id: input.quote.id, max_cost: input.quote.maxCost } : {}),
    },
    serviceInvokeResponseSchema
  );
}

export function requestServiceStatus(
  target: ServiceTarget,
  input: { userRef: string; targetInvocationId: string; jobId: string | null }
) {
  return performServiceOperation(
    target,
    {
      ...base(target),
      operation: "status",
      rearvy_user_ref: input.userRef,
      target_invocation_id: input.targetInvocationId,
      ...(input.jobId ? { job_id: input.jobId } : {}),
    },
    serviceStatusResponseSchema
  );
}

export function requestServiceLinkStart(
  target: ServiceTarget,
  input: { userRef: string; returnUrl: string }
) {
  return performServiceOperation(
    target,
    {
      ...base(target),
      operation: "link_start",
      rearvy_user_ref: input.userRef,
      return_url: input.returnUrl,
    },
    serviceLinkStartResponseSchema
  );
}

export function requestServiceLinkStatus(target: ServiceTarget, input: { userRef: string }) {
  return performServiceOperation(
    target,
    { ...base(target), operation: "link_status", rearvy_user_ref: input.userRef },
    serviceLinkStatusResponseSchema
  );
}
