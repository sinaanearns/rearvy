import { z } from "zod";
import { httpsUrlSchema } from "@/lib/rearvy-connectors/manifest";
import {
  SERVICE_CONTRACT_VERSION,
  findToolPricing,
  formatServiceMoney,
  type ServiceAccess,
  type ServiceDefinition,
  type ServiceToolPricing,
} from "@/lib/business-listings/setup-package";

/**
 * The `rearvy.service/1` wire contract: what Rearvy sends to a service that
 * registered through the setup package, how it reads the answers, and how it
 * decides what a failure means.
 *
 * Transport (HMAC signature, timestamp, idempotency key, SSRF guard, response
 * cap) is shared with webhook connectors — see `sendSignedConnectorRequest` in
 * `webhook-executor.ts`. The business-facing description of the same contract
 * lives in `lib/business-listings/setup-prompt.ts`; change them together.
 *
 * Everything here is pure so the decisions that protect users' money — which
 * failures are safe to fall back from, whether a quote is enforceable, whether
 * a receipt stayed within what the user approved — are unit tested directly.
 */

export type ServiceOperation =
  | "health"
  | "preflight"
  | "invoke"
  | "status"
  | "link_start"
  | "link_status";

export type ServiceCostAmount = { credits: number } | { amount: number; currency: string };

interface ServiceRequestBase {
  contract: typeof SERVICE_CONTRACT_VERSION;
  service_id: string;
  /** Unique per HTTP request; the Idempotency-Key for everything except invoke. */
  request_id: string;
}

export type ServiceRequest =
  | (ServiceRequestBase & { operation: "health" })
  | (ServiceRequestBase & {
      operation: "preflight";
      tool_id: string;
      arguments: Record<string, unknown>;
      rearvy_user_ref: string;
    })
  | (ServiceRequestBase & {
      operation: "invoke";
      tool_id: string;
      arguments: Record<string, unknown>;
      rearvy_user_ref: string;
      /** Stable across Rearvy's retries of one tool call; the service dedupes on it. */
      invocation_id: string;
      quote_id?: string;
      max_cost?: ServiceCostAmount;
    })
  | (ServiceRequestBase & {
      operation: "status";
      rearvy_user_ref: string;
      target_invocation_id: string;
      job_id?: string;
    })
  | (ServiceRequestBase & {
      operation: "link_start";
      rearvy_user_ref: string;
      return_url: string;
    })
  | (ServiceRequestBase & { operation: "link_status"; rearvy_user_ref: string });

/** The idempotency key the transport sends for a request. */
export function serviceIdempotencyKey(request: ServiceRequest): string {
  return request.operation === "invoke" ? request.invocation_id : request.request_id;
}

const isoTimestampSchema = z
  .string()
  .trim()
  .max(40)
  .refine((value) => !Number.isNaN(Date.parse(value)), "Must be an ISO 8601 timestamp.");

const nonNegativeNumberSchema = z.number().finite().nonnegative().max(1_000_000_000);

export const serviceCostAmountSchema = z
  .object({
    credits: nonNegativeNumberSchema.optional(),
    amount: nonNegativeNumberSchema.optional(),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/)
      .optional(),
  })
  .superRefine((value, context) => {
    const hasCredits = typeof value.credits === "number";
    const hasAmount = typeof value.amount === "number";
    if (hasCredits === hasAmount) {
      context.addIssue({ code: "custom", message: "Give exactly one of credits or amount." });
    }
    if (hasAmount && !value.currency) {
      context.addIssue({ code: "custom", message: "A money amount needs its currency." });
    }
  })
  .transform((value): ServiceCostAmount =>
    typeof value.credits === "number"
      ? { credits: value.credits }
      : { amount: value.amount ?? 0, currency: value.currency ?? "" }
  );

const chargeableAccessSchema = z.enum(["free", "included", "paid", "credits", "rearvy_credits"]);

export const serviceUnavailableReasonSchema = z.enum([
  "plan_restricted",
  "allowance_exhausted",
  "credits_exhausted",
  "rate_limited",
  "input_not_supported",
  "maintenance",
]);

export const serviceHealthResponseSchema = z.object({
  ok: z.literal(true),
  contract: z.literal(SERVICE_CONTRACT_VERSION),
  tools: z.array(z.string().trim().min(1).max(80)).max(200),
});

export const servicePreflightResponseSchema = z.object({
  available: z.boolean(),
  unavailable_reason: serviceUnavailableReasonSchema.nullable().default(null),
  plan: z.object({
    id: z.string().trim().min(1).max(80),
    name: z.string().trim().min(1).max(80),
  }),
  access: chargeableAccessSchema,
  allowance: z
    .object({
      remaining: nonNegativeNumberSchema,
      limit: nonNegativeNumberSchema.nullable().default(null),
      unit: z.string().trim().min(1).max(40),
      resets_at: isoTimestampSchema.nullable().default(null),
    })
    .nullable()
    .default(null),
  credits: z
    .object({
      balance: z.number().finite().max(1_000_000_000),
      unit: z.string().trim().min(1).max(40),
    })
    .nullable()
    .default(null),
  estimate: serviceCostAmountSchema.nullable().default(null),
  quote: z
    .object({
      id: z.string().trim().min(1).max(200),
      expires_at: isoTimestampSchema,
      max_cost: serviceCostAmountSchema,
    })
    .nullable()
    .default(null),
  estimated_wait_seconds: z.number().int().nonnegative().max(86_400).nullable().default(null),
  retry_after_seconds: z.number().int().nonnegative().max(86_400).nullable().default(null),
});

export const serviceReceiptSchema = z.object({
  invocation_id: z.string().trim().min(1).max(200),
  access: chargeableAccessSchema,
  charged: serviceCostAmountSchema.nullable().default(null),
  balance_after: z
    .object({
      credits: z.number().finite().optional(),
      allowance_remaining: nonNegativeNumberSchema.optional(),
    })
    .nullable()
    .default(null),
  charged_at: isoTimestampSchema,
});

const serviceJobSchema = z.object({
  id: z.string().trim().min(1).max(200),
  poll_after_seconds: z.number().int().min(1).max(3_600).default(10),
});

export const serviceInvokeResponseSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("succeeded"),
    output: z.unknown(),
    receipt: serviceReceiptSchema,
  }),
  z.object({
    status: z.literal("pending"),
    job: serviceJobSchema,
    receipt: serviceReceiptSchema.nullable().default(null),
  }),
]);

export const serviceStatusResponseSchema = z.object({
  status: z.enum(["pending", "succeeded", "failed", "not_found"]),
  job: serviceJobSchema.nullable().default(null),
  output: z.unknown().optional(),
  receipt: serviceReceiptSchema.nullable().default(null),
  error: z
    .object({
      code: z.string().trim().max(80),
      message: z.string().trim().max(500).default(""),
    })
    .nullable()
    .default(null),
});

export const serviceLinkStartResponseSchema = z.object({
  link_url: httpsUrlSchema,
  expires_at: isoTimestampSchema,
});

export const serviceLinkStatusResponseSchema = z.object({
  linked: z.boolean(),
  account_label: z.string().trim().max(200).nullable().default(null),
});

const serviceErrorBodySchema = z.object({
  error: z.object({
    code: z.string().trim().max(80).optional(),
    message: z.string().trim().max(2_000).optional(),
    retry_after_seconds: z.number().int().nonnegative().max(86_400).optional(),
    resets_at: isoTimestampSchema.optional(),
    scope: z.enum(["user", "service"]).optional(),
  }),
});

export type ServicePreflightResponse = z.infer<typeof servicePreflightResponseSchema>;
export type ServiceReceipt = z.infer<typeof serviceReceiptSchema>;
export type ServiceInvokeResponse = z.infer<typeof serviceInvokeResponseSchema>;
export type ServiceStatusResponse = z.infer<typeof serviceStatusResponseSchema>;
export type ServiceUnavailableReason = z.infer<typeof serviceUnavailableReasonSchema>;

/** Wraps a non-object output the same way webhook connectors do. */
export function normalizeServiceOutput(output: unknown): Record<string, unknown> {
  if (output && typeof output === "object" && !Array.isArray(output)) {
    return output as Record<string, unknown>;
  }
  return output === undefined ? {} : { result: output };
}

export type ServiceFailureKind =
  /** 401/403 — the service refused Rearvy's key or signature. */
  | "auth_failed"
  /** 402 — the user's plan or balance does not cover this call. */
  | "payment_required"
  /** 429 — a temporary limit; retry after the reset. */
  | "rate_limited"
  /** 503 or unreachable — an outage; nothing ran. */
  | "unavailable"
  /** 409 — the quote is missing, expired, or would be exceeded; nothing ran. */
  | "quote_invalid"
  /** 400/404/422 — the request itself was refused; nothing ran. */
  | "invalid_request"
  /** The service did not follow the contract. */
  | "contract_violation"
  /** An invoke whose outcome is unknown; it must be resolved before anything else. */
  | "uncertain";

export interface ServiceFailure {
  kind: ServiceFailureKind;
  /** "no" means the contract guarantees nothing ran and nothing was charged. */
  executed: "no" | "unknown";
  /** Rearvy-authored explanation; never the service's own text. */
  message: string;
  /** The service's error code, when it sent one. */
  code: string | null;
  /** The service's own message: untrusted, plain text only, truncated. */
  serviceMessage: string | null;
  retryAfterSeconds: number | null;
  resetsAt: string | null;
  scope: "user" | "service" | null;
  httpStatus: number | null;
}

const MAX_RETRY_AFTER_SECONDS = 86_400;

/** Reads a Retry-After header in either seconds or HTTP-date form. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.min(Number(trimmed), MAX_RETRY_AFTER_SECONDS);
  }
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return null;
  return Math.min(Math.max(0, Math.ceil((date - now) / 1_000)), MAX_RETRY_AFTER_SECONDS);
}

function readErrorBody(text: string) {
  try {
    const parsed = serviceErrorBodySchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data.error : null;
  } catch {
    return null;
  }
}

function untrustedText(value: string | undefined | null) {
  if (!value) return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  return cleaned ? cleaned.slice(0, 200) : null;
}

const FAILURE_MESSAGES: Record<ServiceFailureKind, (serviceName: string) => string> = {
  auth_failed: (name) => `${name} refused Rearvy's credentials. The business needs to re-check its connection.`,
  payment_required: (name) => `${name} needs a paid plan or more credits for this.`,
  rate_limited: (name) => `${name} is at its usage limit right now.`,
  unavailable: (name) => `${name} is temporarily unavailable.`,
  quote_invalid: (name) => `${name}'s price for this changed or expired before it ran.`,
  invalid_request: (name) => `${name} could not accept this request.`,
  contract_violation: (name) => `${name} returned a response Rearvy could not verify.`,
  uncertain: (name) => `Rearvy could not confirm whether ${name} completed this.`,
};

export function serviceFailure(
  kind: ServiceFailureKind,
  serviceName: string,
  details: Partial<Omit<ServiceFailure, "kind" | "message">> = {}
): ServiceFailure {
  return {
    kind,
    executed: details.executed ?? (kind === "uncertain" ? "unknown" : "no"),
    message: FAILURE_MESSAGES[kind](serviceName),
    code: details.code ?? null,
    serviceMessage: details.serviceMessage ?? null,
    retryAfterSeconds: details.retryAfterSeconds ?? null,
    resetsAt: details.resetsAt ?? null,
    scope: details.scope ?? null,
    httpStatus: details.httpStatus ?? null,
  };
}

/**
 * Maps a non-2xx answer to a failure kind. Refusal statuses are, by contract,
 * guarantees that nothing ran; any other server error on an invoke leaves the
 * outcome unknown, because the service may have started before it failed.
 */
export function classifyServiceHttpFailure(input: {
  operation: ServiceOperation;
  serviceName: string;
  status: number;
  retryAfterHeader: string | null;
  bodyText: string;
  now?: number;
}): ServiceFailure {
  const body = readErrorBody(input.bodyText);
  const retryAfterSeconds =
    parseRetryAfter(input.retryAfterHeader, input.now) ?? body?.retry_after_seconds ?? null;
  const details = {
    code: body?.code ?? null,
    serviceMessage: untrustedText(body?.message),
    retryAfterSeconds,
    resetsAt: body?.resets_at ?? null,
    scope: body?.scope ?? null,
    httpStatus: input.status,
  };

  const { status } = input;
  if (status === 401 || status === 403) return serviceFailure("auth_failed", input.serviceName, details);
  if (status === 402) return serviceFailure("payment_required", input.serviceName, details);
  if (status === 409) return serviceFailure("quote_invalid", input.serviceName, details);
  if (status === 429) return serviceFailure("rate_limited", input.serviceName, details);
  if (status === 503) return serviceFailure("unavailable", input.serviceName, details);
  if (status === 400 || status === 404 || status === 422) {
    return serviceFailure("invalid_request", input.serviceName, details);
  }
  if (status >= 500 && input.operation === "invoke") {
    return serviceFailure("uncertain", input.serviceName, details);
  }
  if (status >= 500) return serviceFailure("unavailable", input.serviceName, details);
  // 3xx and unexpected 4xx: the endpoint is not following the contract.
  return serviceFailure("contract_violation", input.serviceName, {
    ...details,
    executed: input.operation === "invoke" ? "unknown" : "no",
  });
}

/** Connection-level causes that prove the request never reached the service. */
const NOT_SENT_CAUSES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
  "CERT_HAS_EXPIRED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
]);

function errorCauseCode(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if (typeof current === "object" && current !== null) {
      const code = (current as { code?: unknown }).code;
      if (typeof code === "string") return code;
      current = (current as { cause?: unknown }).cause;
    } else {
      break;
    }
  }
  return null;
}

/**
 * Maps a transport exception (fetch rejected, timed out, or the body was too
 * large). Only connection errors prove the request was never delivered; a
 * timeout or a dropped socket after sending leaves an invoke uncertain.
 */
export function classifyServiceTransportFailure(input: {
  operation: ServiceOperation;
  serviceName: string;
  error: unknown;
}): ServiceFailure {
  const cause = errorCauseCode(input.error);
  const message = input.error instanceof Error ? input.error.message : "";

  if (/too large/i.test(message)) {
    return serviceFailure(
      input.operation === "invoke" ? "uncertain" : "contract_violation",
      input.serviceName,
      { code: "response_too_large" }
    );
  }

  if (cause && NOT_SENT_CAUSES.has(cause)) {
    return serviceFailure("unavailable", input.serviceName, { code: cause.toLowerCase() });
  }

  if (input.operation === "invoke") {
    return serviceFailure("uncertain", input.serviceName, {
      code: cause ? cause.toLowerCase() : "transport_error",
    });
  }
  return serviceFailure("unavailable", input.serviceName, {
    code: cause ? cause.toLowerCase() : "transport_error",
  });
}

export function isCreditCost(cost: ServiceCostAmount): cost is { credits: number } {
  return "credits" in cost;
}

/** Tolerance for decimal money and fractional credits. */
const COST_EPSILON = 1e-9;

function sameUnit(left: ServiceCostAmount, right: ServiceCostAmount) {
  if (isCreditCost(left) && isCreditCost(right)) return true;
  if (!isCreditCost(left) && !isCreditCost(right)) return left.currency === right.currency;
  return false;
}

function costValue(cost: ServiceCostAmount) {
  return isCreditCost(cost) ? cost.credits : cost.amount;
}

/** True when `charged` is more than `limit`, or in a different unit. */
export function costExceeds(charged: ServiceCostAmount, limit: ServiceCostAmount): boolean {
  if (!sameUnit(charged, limit)) return true;
  return costValue(charged) > costValue(limit) + COST_EPSILON;
}

export function isZeroCost(cost: ServiceCostAmount | null | undefined) {
  return !cost || costValue(cost) <= COST_EPSILON;
}

export function formatServiceCostAmount(cost: ServiceCostAmount, locale?: string): string {
  if (isCreditCost(cost)) {
    const value = Number.isInteger(cost.credits) ? cost.credits.toLocaleString("en-US") : String(cost.credits);
    return `${value} ${cost.credits === 1 ? "credit" : "credits"}`;
  }
  return formatServiceMoney(cost.amount, cost.currency, locale);
}

/** A quote Rearvy may hand back to the service; never longer-lived than this. */
export const MAX_QUOTE_LIFETIME_MS = 30 * 60_000;
const QUOTE_CLOCK_SKEW_MS = 60_000;

export interface VerifiedQuote {
  id: string;
  expiresAt: string;
  maxCost: ServiceCostAmount;
}

export interface VerifiedPreflight {
  available: boolean;
  unavailableReason: ServiceUnavailableReason | null;
  planId: string;
  planName: string;
  access: Exclude<ServiceAccess, "unavailable" | "unknown">;
  /** True when running this call spends money or credits. */
  chargeable: boolean;
  estimate: ServiceCostAmount | null;
  quote: VerifiedQuote | null;
  allowance: ServicePreflightResponse["allowance"];
  credits: ServicePreflightResponse["credits"];
  estimatedWaitSeconds: number | null;
  retryAfterSeconds: number | null;
  declaredRow: ServiceToolPricing;
}

export type PreflightVerification =
  | { ok: true; preflight: VerifiedPreflight }
  | { ok: false; reason: string };

function declaredCurrency(row: ServiceToolPricing): string | null {
  if (row.cost.type === "fixed" || row.cost.type === "per_unit") return row.cost.currency ?? null;
  return null;
}

/**
 * Checks a live preflight against the reviewed, published pricing before
 * Rearvy believes a word of it. A service may report the user's current plan,
 * balance, and exact estimate, but it may not report a plan it never declared,
 * call a charged tool free (or the reverse), change the unit it charges in,
 * or quote a fixed price different from the one Rearvy reviewed.
 */
export function verifyPreflight(input: {
  preflight: ServicePreflightResponse;
  definition: Pick<ServiceDefinition, "plans" | "toolPricing">;
  toolId: string;
  now?: number;
}): PreflightVerification {
  const { preflight, definition, toolId } = input;
  const now = input.now ?? Date.now();

  const plan = definition.plans.find((entry) => entry.id === preflight.plan.id);
  if (!plan) {
    return { ok: false, reason: `reported plan '${preflight.plan.id}', which it never declared` };
  }

  const row = findToolPricing(definition, toolId, plan.id);
  if (!row) {
    return { ok: false, reason: `has no declared pricing for this tool on the ${plan.name} plan` };
  }
  if (row.access === "unknown") {
    return { ok: false, reason: `has not decided what this tool costs on the ${plan.name} plan` };
  }
  if (row.access === "unavailable") {
    if (preflight.available) {
      return { ok: false, reason: `reported the tool as available on ${plan.name}, where it is declared unavailable` };
    }
  } else if (row.access !== preflight.access) {
    return {
      ok: false,
      reason: `reported '${preflight.access}' access on ${plan.name}, but declared '${row.access}'`,
    };
  }

  const chargeable =
    preflight.access === "paid" || preflight.access === "credits" || preflight.access === "rearvy_credits";
  const base = {
    available: preflight.available,
    unavailableReason: preflight.available ? null : preflight.unavailable_reason ?? "maintenance",
    planId: plan.id,
    planName: plan.name,
    access: preflight.access,
    chargeable,
    allowance: preflight.allowance,
    credits: preflight.credits,
    estimatedWaitSeconds: preflight.estimated_wait_seconds,
    retryAfterSeconds: preflight.retry_after_seconds,
    declaredRow: row,
  } as const;

  if (!chargeable) {
    if (!isZeroCost(preflight.estimate) || preflight.quote) {
      return { ok: false, reason: `quoted a charge for '${preflight.access}' access` };
    }
    return { ok: true, preflight: { ...base, estimate: null, quote: null } };
  }

  if (!preflight.available) {
    return { ok: true, preflight: { ...base, estimate: preflight.estimate, quote: null } };
  }

  const estimate = preflight.estimate;
  const quote = preflight.quote;
  if (!estimate || isZeroCost(estimate)) {
    return { ok: false, reason: "reported a charged call without a cost estimate" };
  }
  if (!quote) {
    return { ok: false, reason: "reported a charged call without an enforceable quote" };
  }

  if (preflight.access === "credits" && !isCreditCost(estimate)) {
    return { ok: false, reason: "priced a credits tool in money" };
  }
  if (preflight.access === "paid" && isCreditCost(estimate)) {
    return { ok: false, reason: "priced a paid tool in credits" };
  }
  if (
    preflight.access === "rearvy_credits" &&
    (isCreditCost(estimate) || estimate.currency !== "USD" || isCreditCost(quote.max_cost) || quote.max_cost.currency !== "USD")
  ) {
    return { ok: false, reason: "priced a Rearvy-credits tool in something other than US dollars" };
  }
  if (!isCreditCost(estimate)) {
    const currency = declaredCurrency(row);
    if (currency && currency !== estimate.currency) {
      return { ok: false, reason: `quoted in ${estimate.currency}, but declared ${currency}` };
    }
  }
  if (!sameUnit(estimate, quote.max_cost) || costExceeds(estimate, quote.max_cost)) {
    return { ok: false, reason: "quoted a maximum below its own estimate" };
  }

  if (row.cost.type === "fixed") {
    const declared: ServiceCostAmount =
      typeof row.cost.credits === "number"
        ? { credits: row.cost.credits }
        : { amount: row.cost.amount ?? 0, currency: row.cost.currency ?? "" };
    if (!sameUnit(declared, estimate) || Math.abs(costValue(declared) - costValue(estimate)) > COST_EPSILON) {
      return { ok: false, reason: "quoted a fixed-price tool at a different price than it declared" };
    }
    if (costExceeds(quote.max_cost, declared)) {
      return { ok: false, reason: "quoted a maximum above its declared fixed price" };
    }
  }

  const expiresAt = Date.parse(quote.expires_at);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) {
    return { ok: false, reason: "returned a quote that has already expired" };
  }
  if (expiresAt > now + MAX_QUOTE_LIFETIME_MS + QUOTE_CLOCK_SKEW_MS) {
    return { ok: false, reason: "returned a quote valid for longer than 30 minutes" };
  }

  return {
    ok: true,
    preflight: {
      ...base,
      estimate,
      quote: { id: quote.id, expiresAt: new Date(expiresAt).toISOString(), maxCost: quote.max_cost },
    },
  };
}

export type ReceiptVerification = { ok: true } | { ok: false; violation: string };

/**
 * Confirms a receipt belongs to this invocation and stayed within what the
 * user approved. A free or included call may charge nothing; a charged call
 * may charge at most the approved maximum, in the approved unit.
 */
export function verifyReceipt(input: {
  receipt: ServiceReceipt;
  invocationId: string;
  approvedMaxCost: ServiceCostAmount | null;
}): ReceiptVerification {
  const { receipt, invocationId, approvedMaxCost } = input;
  if (receipt.invocation_id !== invocationId) {
    return { ok: false, violation: "returned a receipt for a different invocation" };
  }

  const charged = receipt.charged;
  if (!charged || isZeroCost(charged)) return { ok: true };

  if (!approvedMaxCost) {
    return { ok: false, violation: "charged for a call that was approved as free" };
  }
  if (costExceeds(charged, approvedMaxCost)) {
    return { ok: false, violation: "charged more than the approved maximum" };
  }
  return { ok: true };
}

/** True when a quote can still be honoured at `now`. */
export function quoteIsFresh(quote: Pick<VerifiedQuote, "expiresAt">, now = Date.now()) {
  const expiresAt = Date.parse(quote.expiresAt);
  return Number.isFinite(expiresAt) && expiresAt > now;
}
