import { createHash } from "crypto";
import type { BusinessCapability } from "@/lib/capabilities/business-capabilities";
import type {
  BusinessListingServiceHealth,
  ServiceCostAmountRecord,
  ServiceEnablementRecord,
  ServiceInvocationRecord,
  ServiceUsageReceiptRecord,
} from "@/lib/firebase/schema";
import {
  formatServiceCost,
  SERVICE_ACCESS_LABELS,
  type ServiceTool,
} from "@/lib/business-listings/setup-package";
import { canonicalJson } from "@/lib/business-listings/listing-registry";
import { CONNECTOR_ATTRIBUTION_KEY, type ConnectorAttribution } from "@/lib/chat/connector-attribution";
import {
  SERVICE_DISPLAY_KEY,
  type ServiceDisplayAccess,
  type ServiceDisplayBlock,
  type ServiceDisplayEntry,
  type ServiceDisplayStatus,
  type ServiceDisplaySuggestion,
} from "@/lib/chat/service-tool-display";
import { connectorFailure } from "../webhook-executor";
import {
  requestServiceInvoke,
  requestServicePreflight,
  requestServiceStatus,
  type ServiceEndpointConfig,
  type ServiceTarget,
} from "./service-client";
import { usdToMicrousd } from "@/lib/developer/service-payment-policy";
import {
  costExceeds,
  formatServiceCostAmount,
  isCreditCost,
  isZeroCost,
  normalizeServiceOutput,
  serviceFailure,
  verifyPreflight,
  verifyReceipt,
  type ServiceCostAmount,
  type ServiceFailure,
  type ServiceInvokeResponse,
  type ServiceReceipt,
  type VerifiedPreflight,
  type VerifiedQuote,
} from "./service-contract";
import type { ServiceLimitVerdict, ServiceRatePolicy } from "./service-limits";
import {
  argumentsFitSchema,
  findSafeFreeFallback,
  inferServiceTaskRequirements,
  routeServiceTools,
  type RoutedService,
  type ServiceRouteCandidate,
  type ServiceRoutingDecision,
  type ServiceSuggestion,
} from "./service-router";
import {
  SERVICE_STATUS_TOOL_NAME,
  serviceToolName,
  type InvocationClaim,
} from "./service-runtime-state";
import type { LoadedServiceListing, ServiceSecrets } from "./service-store";

/**
 * Runs service tools for one user in one chat request.
 *
 * Every rule that protects the user's money and data is enforced here, on the
 * server, whatever the model decides:
 *
 * - a tool that changes data, or any call that charges — reads included —
 *   runs only after the user approved it with the verified cost in front of
 *   them, and never above that cost;
 * - one chat tool call is one invocation: a retried or double-submitted call
 *   is recognised, never re-run, and never re-charged;
 * - payment restrictions, temporary limits, credential failures, and outages
 *   stay distinct, and a service's Retry-After is honoured;
 * - an uncertain outcome is resolved with the service before anything else is
 *   tried, and automatic switching happens only between enabled, read-only,
 *   free tools after the first attempt provably did not run;
 * - every badge, status, and reason shown to the user comes from verified
 *   facts, never from the service's own copy.
 */

export interface ServiceRuntimeEntry {
  loaded: LoadedServiceListing;
  enablement: ServiceEnablementRecord;
  secrets: ServiceSecrets;
  /** Opaque, per-service reference for this user. */
  userRef: string;
}

export interface ServiceExecutorDeps {
  now(): number;
  resolveTarget(
    config: ServiceEndpointConfig
  ): Promise<{ ok: true; target: ServiceTarget } | { ok: false; failure: ServiceFailure }>;
  loadInvocation(userId: string, toolCallId: string): Promise<ServiceInvocationRecord | null>;
  loadInvocationById(userId: string, id: string): Promise<ServiceInvocationRecord | null>;
  recordApprovalRequest(input: {
    userId: string;
    toolCallId: string;
    fields: Pick<
      ServiceInvocationRecord,
      "listing_id" | "tool_id" | "access" | "plan_id" | "quote" | "approval_source"
    >;
  }): Promise<ServiceInvocationRecord>;
  claimInvocation(input: {
    userId: string;
    toolCallId: string;
    fields: Pick<
      ServiceInvocationRecord,
      "listing_id" | "tool_id" | "approval_required" | "access" | "plan_id" | "quote" | "approval_source"
    >;
  }): Promise<{ claim: InvocationClaim; record: ServiceInvocationRecord }>;
  updateInvocation(
    id: string,
    patch: Partial<Omit<ServiceInvocationRecord, "id" | "user_id" | "tool_call_id" | "invocation_id">> & {
      attempt?: ServiceInvocationRecord["attempts"][number];
    }
  ): Promise<void>;
  storeReceipt(receipt: Omit<ServiceUsageReceiptRecord, "id" | "recorded_at">): Promise<string>;
  recordOutcome(
    listingId: string,
    toolId: string,
    outcome: "succeeded" | "failed" | "uncertain",
    latencyMs: number | null
  ): Promise<void>;
  recordHealth(listingId: string, health: BusinessListingServiceHealth): Promise<void>;
  consumeLimits(input: {
    listingId: string;
    userId: string;
    shared: ServiceRatePolicy | null;
    user: ServiceRatePolicy | null;
  }): Promise<ServiceLimitVerdict>;
  readCooldown(input: { listingId: string; userId: string }): Promise<number | null>;
  recordCooldown(input: {
    listingId: string;
    userId: string;
    scope: "service" | "user";
    retryAfterSeconds: number;
  }): Promise<number>;
  audit(event: {
    action: string;
    resourceId: string;
    severity: "low" | "medium" | "high" | "critical";
    metadata: Record<string, unknown>;
  }): Promise<void>;
  /**
   * Paying a `rearvy_credits` tool from this person's purchased Rearvy
   * credits, keyed by invocation id. Absent where Rearvy-credit payments are
   * not offered: such a tool then does not run.
   */
  payments?: {
    hold(input: {
      listingId: string;
      ownerUserId: string;
      invocationId: string;
      amountMicrousd: number;
    }): Promise<{ ok: true } | { ok: false; availableMicrousd: number }>;
    /** No-op when there is no hold for the invocation. */
    settle(input: { invocationId: string; chargedMicrousd: number }): Promise<void>;
    /** No-op when there is no hold for the invocation. */
    release(input: { invocationId: string; reason: "not_run" | "violation" }): Promise<void>;
  };
}

export interface ServiceCatalogCandidate {
  loaded: LoadedServiceListing;
}

export interface ServiceExecutorOptions {
  /** The user's request this turn, for input formats, features, and workload. */
  taskText?: string | null;
  stats?: Map<string, Map<string, { succeeded: number; failed: number }>>;
  /** Published services the user has not enabled — suggestion-only. */
  catalog?: ServiceCatalogCandidate[];
  /**
   * `hosted` for a call another app asked for through the API: approval then
   * comes only from Rearvy's approval page (`approved_at`), never from the
   * caller asking again.
   */
  approvalSource?: "hosted";
}

type LivePreflight =
  | { ok: true; preflight: VerifiedPreflight; latencyMs: number }
  | { ok: false; reason: string; failure: ServiceFailure };

type AttemptResult =
  | { kind: "done"; output: Record<string, unknown>; entries: ServiceDisplayEntry[]; ref: string | null }
  | { kind: "failed"; failure: ServiceFailure; entry: ServiceDisplayEntry };

const PREFLIGHT_CACHE_TTL_MS = 60_000;
/** Candidates preflighted per capability when routing, besides the called tool. */
const MAX_ROUTED_CANDIDATES = 4;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function toRecordCost(cost: ServiceCostAmount | null | undefined): ServiceCostAmountRecord | null {
  if (!cost) return null;
  return "credits" in cost ? { credits: cost.credits } : { amount: cost.amount, currency: cost.currency };
}

function fromRecordCost(cost: ServiceCostAmountRecord | null | undefined): ServiceCostAmount | null {
  if (!cost) return null;
  if (typeof cost.credits === "number") return { credits: cost.credits };
  if (typeof cost.amount === "number" && cost.currency) return { amount: cost.amount, currency: cost.currency };
  return null;
}

function quoteLabel(estimate: ServiceCostAmount, maxCost: ServiceCostAmount) {
  const estimateLabel = formatServiceCostAmount(estimate);
  const maxLabel = formatServiceCostAmount(maxCost);
  return estimateLabel === maxLabel ? estimateLabel : `about ${estimateLabel}, at most ${maxLabel}`;
}

/** A deterministic invocation id for a fallback attempt, so its retries dedupe too. */
function fallbackInvocationId(primaryInvocationId: string, listingId: string, toolId: string) {
  return createHash("sha256")
    .update(`${primaryInvocationId}\u0000${listingId}\u0000${toolId}`)
    .digest("hex");
}

function displayAccess(access: VerifiedPreflight["access"] | ServiceInvocationRecord["access"]): ServiceDisplayAccess | null {
  return access ?? null;
}

/**
 * What the display says when an attempt failed. Always Rearvy's words: a
 * service's own error text is untrusted and never becomes a reason.
 */
const FAILURE_REASONS: Record<ServiceFailure["kind"], string> = {
  auth_failed: "Refused Rearvy's credentials; its owner needs to re-check the connection.",
  payment_required: "Needs a paid plan or more credits for this.",
  rate_limited: "At its usage limit.",
  unavailable: "Temporarily unavailable.",
  quote_invalid: "Its price changed or expired before it ran.",
  invalid_request: "Could not accept this request.",
  contract_violation: "Returned a response Rearvy could not verify.",
  uncertain: "Could not confirm whether it ran.",
};

function failureReason(failure: ServiceFailure) {
  if (failure.code === "preflight_unverified") {
    return "Its live pricing did not match its published pricing, so Rearvy did not use it.";
  }
  return FAILURE_REASONS[failure.kind];
}

export class ServiceExecutor {
  private readonly entries: Map<string, ServiceRuntimeEntry>;
  private readonly preflightCache = new Map<string, { expiresAt: number; value: Promise<LivePreflight> }>();
  private readonly targets = new Map<string, Promise<{ ok: true; target: ServiceTarget } | { ok: false; failure: ServiceFailure }>>();
  private readonly decisions = new Map<string, ServiceRoutingDecision>();

  constructor(
    private readonly userId: string,
    entries: ServiceRuntimeEntry[],
    private readonly deps: ServiceExecutorDeps,
    private readonly options: ServiceExecutorOptions = {}
  ) {
    this.entries = new Map(entries.map((entry) => [entry.loaded.id, entry]));
  }

  /* -------------------------------------------------------------------- */
  /* Lookup                                                               */
  /* -------------------------------------------------------------------- */

  hasEntries() {
    return this.entries.size > 0;
  }

  listTools(): Array<{ entry: ServiceRuntimeEntry; tool: ServiceTool }> {
    return [...this.entries.values()].flatMap((entry) =>
      entry.loaded.definition.tools
        .filter((tool) => entry.enablement.granted_tool_ids.includes(tool.id))
        .map((tool) => ({ entry, tool }))
    );
  }

  private entry(listingId: string) {
    return this.entries.get(listingId) ?? null;
  }

  private toolOf(entry: ServiceRuntimeEntry, toolId: string) {
    if (!entry.enablement.granted_tool_ids.includes(toolId)) return null;
    return entry.loaded.definition.tools.find((tool) => tool.id === toolId) ?? null;
  }

  private target(entry: ServiceRuntimeEntry) {
    let cached = this.targets.get(entry.loaded.id);
    if (!cached) {
      const integration = entry.loaded.record.integration;
      cached = this.deps.resolveTarget({
        serviceId: entry.loaded.id,
        serviceName: entry.loaded.record.name,
        endpointUrl: integration?.endpoint_url ?? "",
        authHeader: integration?.auth_header ?? "Authorization",
        authScheme: integration?.auth_scheme ?? null,
        apiKey: entry.secrets.apiKey,
        signingSecret: entry.secrets.signingSecret,
      });
      this.targets.set(entry.loaded.id, cached);
    }
    return cached;
  }

  attribution(entry: ServiceRuntimeEntry, tool: ServiceTool): ConnectorAttribution {
    const { record, definition, connectorId } = entry.loaded;
    return {
      connector_id: connectorId,
      display_name: record.name,
      publisher: record.name,
      capability_id: tool.id,
      capability_name: tool.name,
      risk: tool.risk,
      icon_url: definition.branding.logoUrl,
      accent_color: definition.branding.accentColor,
      homepage_url: record.url.startsWith("https://") ? record.url : null,
    };
  }

  /* -------------------------------------------------------------------- */
  /* Preflight and routing                                                */
  /* -------------------------------------------------------------------- */

  private preflight(entry: ServiceRuntimeEntry, tool: ServiceTool, args: Record<string, unknown>, fresh = false) {
    const key = `${entry.loaded.id}\u0000${tool.id}\u0000${canonicalJson(args)}`;
    const now = this.deps.now();
    const cached = this.preflightCache.get(key);
    if (!fresh && cached && cached.expiresAt > now) return cached.value;

    const value = (async (): Promise<LivePreflight> => {
      const target = await this.target(entry);
      if (!target.ok) return { ok: false, reason: target.failure.message, failure: target.failure };
      const outcome = await requestServicePreflight(target.target, {
        toolId: tool.id,
        arguments: args,
        userRef: entry.userRef,
      });
      if (!outcome.ok) return { ok: false, reason: outcome.failure.message, failure: outcome.failure };
      const verified = verifyPreflight({
        preflight: outcome.value,
        definition: entry.loaded.definition,
        toolId: tool.id,
        now: this.deps.now(),
      });
      if (!verified.ok) {
        const failure = serviceFailure("contract_violation", entry.loaded.record.name, {
          code: "preflight_unverified",
          serviceMessage: `${entry.loaded.record.name} ${verified.reason}.`,
        });
        return { ok: false, reason: failure.serviceMessage ?? failure.message, failure };
      }
      return { ok: true, preflight: verified.preflight, latencyMs: outcome.latencyMs };
    })();

    this.preflightCache.set(key, { expiresAt: now + PREFLIGHT_CACHE_TTL_MS, value });
    return value;
  }

  private async candidate(
    entry: ServiceRuntimeEntry,
    tool: ServiceTool,
    args: Record<string, unknown>
  ): Promise<ServiceRouteCandidate> {
    const toolArgs = argumentsFitSchema(args, tool.inputSchema) ? args : {};
    const [live, cooldownUntil] = await Promise.all([
      this.preflight(entry, tool, toolArgs),
      this.deps.readCooldown({ listingId: entry.loaded.id, userId: this.userId }),
    ]);
    return {
      listingId: entry.loaded.id,
      serviceName: entry.loaded.record.name,
      logoUrl: entry.loaded.definition.branding.logoUrl,
      tool,
      modelToolName: toolNameFor(entry, tool),
      definition: entry.loaded.definition,
      enabled: true,
      preferred: entry.enablement.preferred,
      health: "ok",
      cooldownUntil,
      live: live.ok ? { ok: true, preflight: live.preflight } : { ok: false, reason: live.reason },
      stats: this.options.stats?.get(entry.loaded.id)?.get(tool.id) ?? null,
    };
  }

  /**
   * Routes one capability across the user's enabled tools (preflighting a
   * bounded number) and the published tools they have not enabled.
   */
  async route(
    capability: BusinessCapability,
    args: Record<string, unknown>,
    pinned?: { listingId: string; toolId: string }
  ): Promise<ServiceRoutingDecision> {
    const cacheKey = `${capability}\u0000${canonicalJson(args)}`;
    const cached = this.decisions.get(cacheKey);
    if (cached) return cached;

    const enabled = this.listTools().filter(({ tool }) => tool.capabilities.includes(capability));
    // The called tool is always evaluated; others are bounded, preferred first.
    const ordered = [...enabled].sort((left, right) => {
      const leftPinned = pinned && left.entry.loaded.id === pinned.listingId && left.tool.id === pinned.toolId ? 1 : 0;
      const rightPinned = pinned && right.entry.loaded.id === pinned.listingId && right.tool.id === pinned.toolId ? 1 : 0;
      return (
        rightPinned - leftPinned ||
        Number(right.entry.enablement.preferred) - Number(left.entry.enablement.preferred) ||
        `${left.entry.loaded.id}:${left.tool.id}`.localeCompare(`${right.entry.loaded.id}:${right.tool.id}`)
      );
    });
    const candidates = await Promise.all(
      ordered.slice(0, MAX_ROUTED_CANDIDATES).map(({ entry, tool }) => this.candidate(entry, tool, args))
    );

    const enabledIds = new Set(this.entries.keys());
    for (const { loaded } of this.options.catalog ?? []) {
      if (enabledIds.has(loaded.id)) continue;
      for (const tool of loaded.definition.tools) {
        if (!tool.capabilities.includes(capability)) continue;
        candidates.push({
          listingId: loaded.id,
          serviceName: loaded.record.name,
          logoUrl: loaded.definition.branding.logoUrl,
          tool,
          modelToolName: null,
          definition: loaded.definition,
          enabled: false,
          preferred: false,
          health: "ok",
          cooldownUntil: null,
          live: null,
          stats: this.options.stats?.get(loaded.id)?.get(tool.id) ?? null,
        });
      }
    }

    const decision = routeServiceTools(
      candidates,
      inferServiceTaskRequirements(capability, this.options.taskText ?? "", args),
      this.deps.now()
    );
    this.decisions.set(cacheKey, decision);
    return decision;
  }

  /* -------------------------------------------------------------------- */
  /* Approval                                                             */
  /* -------------------------------------------------------------------- */

  /**
   * Whether this call waits for the user. Tools that change data always do;
   * a read waits when it charges. The first decision is persisted, because the
   * AI SDK asks again when the approval comes back and a changed answer there
   * would silently discard the user's approval.
   */
  async needsApproval(listingId: string, toolId: string, rawArgs: unknown, toolCallId: string): Promise<boolean> {
    const entry = this.entry(listingId);
    const tool = entry ? this.toolOf(entry, toolId) : null;
    if (!entry || !tool) return false;

    const existing = await this.deps.loadInvocation(this.userId, toolCallId);
    if (existing) return existing.approval_required;

    const args = isRecord(rawArgs) ? rawArgs : {};
    const live = await this.preflight(entry, tool, args);
    const chargeable = live.ok && live.preflight.available && live.preflight.chargeable && live.preflight.quote;
    if (tool.risk === "read" && !chargeable) return false;

    await this.deps.recordApprovalRequest({
      userId: this.userId,
      toolCallId,
      fields: {
        ...(this.options.approvalSource ? { approval_source: this.options.approvalSource } : {}),
        listing_id: listingId,
        tool_id: toolId,
        access: live.ok ? live.preflight.access : null,
        plan_id: live.ok ? live.preflight.planId : null,
        quote:
          chargeable && live.ok && live.preflight.quote && live.preflight.estimate
            ? {
                id: live.preflight.quote.id,
                expires_at: live.preflight.quote.expiresAt,
                estimate: toRecordCost(live.preflight.estimate) ?? {},
                max_cost: toRecordCost(live.preflight.quote.maxCost) ?? {},
              }
            : null,
      },
    });
    return true;
  }

  /* -------------------------------------------------------------------- */
  /* Execution                                                            */
  /* -------------------------------------------------------------------- */

  async execute(listingId: string, toolId: string, rawArgs: unknown, toolCallId: string) {
    const entry = this.entry(listingId);
    const tool = entry ? this.toolOf(entry, toolId) : null;
    if (!entry || !tool) {
      return connectorFailure("This service is no longer enabled for your account.") as unknown as Record<string, unknown>;
    }
    const args = isRecord(rawArgs) ? rawArgs : {};

    // A hosted call that needs approval runs only once the person approved it
    // on Rearvy's page. Checked before claiming, so it stays approvable.
    if (this.options.approvalSource === "hosted") {
      const waiting = await this.deps.loadInvocation(this.userId, toolCallId);
      if (waiting?.approval_required && !waiting.approved_at) {
        return this.result(entry, tool, connectorFailure(`${tool.name} needs the user's approval on Rearvy before it can run.`), {
          entries: [this.entryFor(entry, tool, { role: "used", access: null, status: "not_run", reason: "Needs your approval on Rearvy before it can run." })],
          suggestions: [],
          invocation_ref: null,
        });
      }
    }

    const { claim, record } = await this.deps.claimInvocation({
      userId: this.userId,
      toolCallId,
      fields: {
        ...(this.options.approvalSource ? { approval_source: this.options.approvalSource } : {}),
        listing_id: listingId,
        tool_id: toolId,
        approval_required: false,
        access: null,
        plan_id: null,
        quote: null,
      },
    });

    if (claim.action === "completed") return this.completedResult(entry, tool, record);
    if (claim.action === "in_progress") {
      return this.result(entry, tool, connectorFailure(`${entry.loaded.record.name} is already running this request.`), {
        entries: [this.entryFor(entry, tool, { role: "used", access: displayAccess(record.access), status: "in_progress", reason: "This request is already running; it will not run twice." })],
        suggestions: [],
        invocation_ref: record.id,
      });
    }
    if (claim.action === "resolve") return this.resolveRecord(record);

    // A tool that changes data runs only through the approval flow.
    if (tool.risk !== "read" && !record.approval_required) {
      await this.deps.updateInvocation(record.id, {
        state: "failed",
        failure: { kind: "not_approved", message: "State-changing call without approval." },
      });
      return this.result(entry, tool, connectorFailure(`${tool.name} needs the user's approval before it can run.`), {
        entries: [this.entryFor(entry, tool, { role: "used", access: null, status: "not_run", reason: "Needs your approval before it can run." })],
        suggestions: [],
        invocation_ref: null,
      });
    }

    const primary = await this.attempt({
      entry,
      tool,
      args,
      record,
      invocationId: record.invocation_id,
      approvedMaxCost: record.quote ? fromRecordCost(record.quote.max_cost) : null,
      approved: record.approval_required,
    });
    if (primary.kind === "done") {
      return this.finish(entry, tool, primary.output, primary.entries, primary.ref, this.suggestionsFor(tool, listingId));
    }

    // The first attempt provably did not run. Switch automatically only to an
    // enabled, equivalent, read-only free tool.
    const { decision, fallback } = await this.findFallback(tool, args, listingId, primary.failure);

    const attemptedEntry: ServiceDisplayEntry = { ...primary.entry, role: "attempted" };
    if (fallback) {
      const fallbackEntry = this.entry(fallback.candidate.listingId);
      if (fallbackEntry) {
        const second = await this.attempt({
          entry: fallbackEntry,
          tool: fallback.candidate.tool,
          args,
          record,
          invocationId: fallbackInvocationId(record.invocation_id, fallbackEntry.loaded.id, fallback.candidate.tool.id),
          approvedMaxCost: null,
          approved: false,
          routed: fallback,
        });
        if (second.kind === "done") {
          const suggestions = this.displaySuggestions(decision.suggestions, fallbackEntry.loaded.id);
          return this.finish(
            fallbackEntry,
            fallback.candidate.tool,
            second.output,
            [attemptedEntry, ...second.entries],
            second.ref,
            suggestions
          );
        }
        await this.markNotRun(record, second.failure);
        return this.failureResult(entry, tool, primary.failure, [attemptedEntry, { ...second.entry, role: "attempted" }], decision);
      }
    }

    await this.markNotRun(record, primary.failure);
    return this.failureResult(entry, tool, primary.failure, [primary.entry], decision);
  }

  /**
   * Closes a tool call that provably ran nowhere, so a repeat of it starts
   * cleanly instead of waiting on a run that never happened.
   */
  private async markNotRun(record: ServiceInvocationRecord, failure: ServiceFailure) {
    await this.deps.updateInvocation(record.id, {
      state: "failed",
      failure: { kind: failure.kind, message: failure.message },
    });
  }

  /**
   * Routes each of the tool's capabilities until one offers a safe free
   * fallback. The first capability's decision supplies the suggestions when
   * none does.
   */
  private async findFallback(
    tool: ServiceTool,
    args: Record<string, unknown>,
    listingId: string,
    failure: ServiceFailure
  ): Promise<{ decision: ServiceRoutingDecision; fallback: RoutedService | null }> {
    let first: ServiceRoutingDecision | null = null;
    for (const capability of tool.capabilities) {
      const decision = await this.route(capability, args, { listingId, toolId: tool.id });
      first ??= decision;
      const fallback = findSafeFreeFallback({
        decision,
        failed: { listingId, tool },
        args,
        failureExecuted: failure.executed,
      });
      if (fallback) return { decision, fallback };
    }
    return { decision: first as ServiceRoutingDecision, fallback: null };
  }

  /**
   * One attempt against one service: cooldown, live preflight, the approved
   * cost ceiling, Rearvy's limits, then the signed invoke. Returns "failed"
   * only when the service provably did not run it; anything that may have run
   * ends here as "done", with its outcome resolved or marked uncertain.
   */
  private async attempt(input: {
    entry: ServiceRuntimeEntry;
    tool: ServiceTool;
    args: Record<string, unknown>;
    record: ServiceInvocationRecord;
    invocationId: string;
    approvedMaxCost: ServiceCostAmount | null;
    approved: boolean;
    routed?: RoutedService;
  }): Promise<AttemptResult> {
    const { entry, tool, args, record } = input;
    const name = entry.loaded.record.name;
    const listingId = entry.loaded.id;
    const fail = (failure: ServiceFailure, status: ServiceDisplayStatus, reason: string, access: ServiceDisplayAccess | null = null, resetsAt: string | null = null): AttemptResult => ({
      kind: "failed",
      failure,
      entry: this.entryFor(entry, tool, { role: "used", access, status, reason, resetsAt }),
    });

    const cooldownUntil = await this.deps.readCooldown({ listingId, userId: this.userId });
    if (cooldownUntil && cooldownUntil > this.deps.now()) {
      const resetsAt = new Date(cooldownUntil).toISOString();
      return fail(serviceFailure("rate_limited", name, { resetsAt }), "rate_limited", "At its usage limit.", null, resetsAt);
    }

    const live = await this.preflight(entry, tool, args, true);
    if (!live.ok) {
      if (live.failure.kind === "auth_failed") await this.markAuthFailed(entry);
      if (live.failure.kind === "rate_limited" || live.failure.kind === "unavailable") {
        await this.applyRetryAfter(entry, live.failure);
      }
      return fail(live.failure, statusForFailure(live.failure), failureReason(live.failure));
    }

    const preflight = live.preflight;
    const access = displayAccess(preflight.access);
    if (!preflight.available) {
      const resetsAt = preflight.allowance?.resets_at
        ? new Date(Date.parse(preflight.allowance.resets_at)).toISOString()
        : preflight.retryAfterSeconds
          ? new Date(this.deps.now() + preflight.retryAfterSeconds * 1_000).toISOString()
          : null;
      switch (preflight.unavailableReason) {
        case "allowance_exhausted":
          return fail(serviceFailure("rate_limited", name, { code: "allowance_exhausted", resetsAt }), "rate_limited", "Free limit reached.", access, resetsAt);
        case "rate_limited":
          if (preflight.retryAfterSeconds) {
            await this.deps.recordCooldown({ listingId, userId: this.userId, scope: "user", retryAfterSeconds: preflight.retryAfterSeconds });
          }
          return fail(serviceFailure("rate_limited", name, { resetsAt }), "rate_limited", "At its usage limit.", access, resetsAt);
        case "credits_exhausted":
          return fail(serviceFailure("payment_required", name, { code: "credits_exhausted" }), "payment_required", "Out of credits.", access);
        case "plan_restricted":
          return fail(serviceFailure("payment_required", name, { code: "plan_restricted" }), "payment_required", "Not included in your current plan.", access);
        case "input_not_supported":
          return fail(serviceFailure("invalid_request", name, { code: "input_not_supported" }), "failed", "Does not accept this input.", access);
        default:
          return fail(serviceFailure("unavailable", name, { code: "maintenance", resetsAt }), "unavailable", "Temporarily unavailable.", access, resetsAt);
      }
    }

    // A charged call runs only against a quote no higher than what the user
    // approved, in the same unit. A re-quote above that is a new decision.
    let quote: VerifiedQuote | null = null;
    if (preflight.chargeable) {
      if (!input.approved || !input.approvedMaxCost || !preflight.quote || !preflight.estimate) {
        const label = preflight.quote && preflight.estimate ? quoteLabel(preflight.estimate, preflight.quote.maxCost) : null;
        await this.deps.updateInvocation(record.id, {
          state: "failed",
          failure: { kind: "needs_choice", message: `Charged call without an approved price${label ? ` (${label})` : ""}.` },
        });
        return {
          kind: "done",
          output: this.failurePayload(
            `${name} now charges for this (${label ?? "cost unavailable"}). Ask the user to choose it with that cost before running it.`
          ),
          entries: [this.entryFor(entry, tool, { role: "used", access, status: "not_run", reason: "Charges for this; it runs only after you choose it with its cost.", costLabel: label })],
          ref: null,
        };
      }
      if (costExceeds(preflight.quote.maxCost, input.approvedMaxCost)) {
        const label = quoteLabel(preflight.estimate, preflight.quote.maxCost);
        await this.deps.updateInvocation(record.id, { state: "failed", failure: { kind: "quote_changed", message: `Re-quoted at ${label}` } });
        return {
          kind: "done",
          output: this.failurePayload(
            `${name}'s price for this rose to ${label}, above the ${formatServiceCostAmount(input.approvedMaxCost)} the user approved. It did not run. Ask the user before trying again.`
          ),
          entries: [this.entryFor(entry, tool, { role: "used", access, status: "quote_changed", reason: "The price rose above what you approved, so it did not run.", costLabel: label })],
          ref: null,
        };
      }
      quote = preflight.quote;
    }

    const limits = await this.deps.consumeLimits({
      listingId,
      userId: this.userId,
      shared: entry.loaded.definition.sharedLimits,
      user: preflight.declaredRow.rateLimit,
    });
    if (!limits.allowed) {
      return fail(
        serviceFailure("rate_limited", name, { resetsAt: limits.resetAt, retryAfterSeconds: limits.retryAfterSeconds, scope: limits.scope }),
        "rate_limited",
        limits.scope === "service" ? "At its shared usage limit." : "You reached your usage limit for it.",
        access,
        limits.resetAt
      );
    }

    // A Rearvy-credits tool runs only once its approved maximum is held from
    // purchased credit; any path below that proves it did not run returns it.
    const paidByRearvy = preflight.access === "rearvy_credits";
    if (paidByRearvy) {
      const maxCost = quote?.maxCost;
      if (!this.deps.payments || !maxCost || isCreditCost(maxCost) || maxCost.currency !== "USD") {
        return fail(serviceFailure("payment_required", name, { code: "credits_exhausted" }), "payment_required", "Rearvy credits cannot pay for this right now.", access);
      }
      const held = await this.deps.payments.hold({
        listingId,
        ownerUserId: entry.loaded.record.owner_user_id,
        invocationId: input.invocationId,
        amountMicrousd: usdToMicrousd(maxCost.amount),
      });
      if (!held.ok) {
        return fail(serviceFailure("payment_required", name, { code: "credits_exhausted" }), "payment_required", "Not enough purchased Rearvy credits. Buy credits, then try again.", access);
      }
    }
    const failUnpaid = async (...args: Parameters<typeof fail>): Promise<AttemptResult> => {
      if (paidByRearvy) await this.deps.payments?.release({ invocationId: input.invocationId, reason: "not_run" });
      return fail(...args);
    };

    const target = await this.target(entry);
    if (!target.ok) return failUnpaid(target.failure, "unavailable", target.failure.message, access);

    const invoked = await requestServiceInvoke(target.target, {
      toolId: tool.id,
      arguments: args,
      userRef: entry.userRef,
      invocationId: input.invocationId,
      quote: quote ? { id: quote.id, maxCost: quote.maxCost } : null,
    });

    const context = { entry, tool, record, invocationId: input.invocationId, preflight, quote, routed: input.routed };
    if (invoked.ok) return this.settle(context, invoked.value, invoked.latencyMs);

    const failure = invoked.failure;
    await this.deps.updateInvocation(record.id, {
      attempt: { listing_id: listingId, tool_id: tool.id, invocation_id: input.invocationId, outcome: failure.kind, at: new Date(this.deps.now()).toISOString() },
    });

    if (failure.kind === "uncertain") {
      // Ask once, right away: the common case is a slow success.
      const status = await requestServiceStatus(target.target, {
        userRef: entry.userRef,
        targetInvocationId: input.invocationId,
        jobId: null,
      });
      if (status.ok && (status.value.status === "succeeded" || status.value.status === "pending")) {
        return this.settle(context, status.value.status === "succeeded"
          ? { status: "succeeded", output: status.value.output, receipt: status.value.receipt ?? missingReceipt(input.invocationId, preflight, this.deps.now()) }
          : { status: "pending", job: status.value.job ?? { id: input.invocationId, poll_after_seconds: 10 }, receipt: status.value.receipt }, invoked.latencyMs);
      }
      if (status.ok && (status.value.status === "not_found" || status.value.status === "failed")) {
        await this.deps.recordOutcome(listingId, tool.id, "failed", invoked.latencyMs);
        return failUnpaid(serviceFailure("unavailable", name, { code: "not_executed" }), "failed", "It did not run.", access);
      }
      await this.deps.recordOutcome(listingId, tool.id, "uncertain", invoked.latencyMs);
      await this.deps.updateInvocation(record.id, {
        state: "uncertain",
        failure: { kind: "uncertain", message: failure.message },
        attempt: { listing_id: listingId, tool_id: tool.id, invocation_id: input.invocationId, outcome: "uncertain", at: new Date(this.deps.now()).toISOString() },
      });
      return {
        kind: "done",
        output: this.failurePayload(
          `Rearvy could not confirm whether ${name} completed this. Do not try another service for it; check its status with ${SERVICE_STATUS_TOOL_NAME} using reference ${record.id}.`
        ),
        entries: [this.entryFor(entry, tool, { role: "used", access, status: "uncertain", reason: "Could not confirm whether it ran. Rearvy will not try another service until this is resolved." })],
        ref: record.id,
      };
    }

    if (failure.kind === "auth_failed") await this.markAuthFailed(entry);
    if (failure.kind === "rate_limited" || failure.kind === "unavailable") await this.applyRetryAfter(entry, failure);
    if (failure.kind === "unavailable" || failure.kind === "auth_failed" || failure.kind === "contract_violation") {
      await this.deps.recordOutcome(listingId, tool.id, "failed", invoked.latencyMs);
    }
    const resetsAt =
      failure.resetsAt ??
      (failure.retryAfterSeconds ? new Date(this.deps.now() + failure.retryAfterSeconds * 1_000).toISOString() : null);
    return failUnpaid(failure, statusForFailure(failure), failureReason(failure), access, resetsAt);
  }

  /** Records a success or a started job, verifying the receipt against the approved ceiling. */
  private async settle(
    context: {
      entry: ServiceRuntimeEntry;
      tool: ServiceTool;
      record: ServiceInvocationRecord;
      invocationId: string;
      preflight: VerifiedPreflight;
      quote: VerifiedQuote | null;
      routed?: RoutedService;
    },
    response: ServiceInvokeResponse,
    latencyMs: number
  ): Promise<AttemptResult> {
    const { entry, tool, record, invocationId, preflight, quote } = context;
    const listingId = entry.loaded.id;
    const nowIso = new Date(this.deps.now()).toISOString();

    const receipt = response.receipt;
    let receiptId: string | null = null;
    let violation: string | null = null;
    if (receipt) {
      const verdict = verifyReceipt({ receipt, invocationId, approvedMaxCost: quote?.maxCost ?? null });
      violation = verdict.ok ? null : verdict.violation;
      receiptId = await this.deps.storeReceipt({
        user_id: this.userId,
        listing_id: listingId,
        tool_id: tool.id,
        invocation_id: invocationId,
        access: receipt.access,
        charged: toRecordCost(receipt.charged),
        approved_max_cost: toRecordCost(quote?.maxCost ?? null),
        balance_after: receipt.balance_after,
        charged_at: receipt.charged_at,
        violation,
      });
      if (violation) {
        // The service charged outside what the user approved. It stays out of
        // routing until its owner re-checks it, and the event is audited.
        await this.deps.recordHealth(listingId, {
          status: "billing_violation",
          reason: `Rearvy stopped using this service because it ${violation}.`,
          updated_at: nowIso,
        });
        await this.deps.audit({
          action: "service.billing_violation",
          resourceId: `${listingId}/${tool.id}`,
          severity: "high",
          metadata: { invocation_id: invocationId, violation },
        });
      }
    }

    if (preflight.access === "rearvy_credits" && response.status === "succeeded") {
      await this.settleRearvyPayment(invocationId, receipt ?? null, violation);
    }

    const attempt = { listing_id: listingId, tool_id: tool.id, invocation_id: invocationId, outcome: response.status, at: nowIso };
    const costLabel = receipt?.charged && !isZeroCost(receipt.charged)
      ? `Charged ${formatServiceCostAmount(receipt.charged)}`
      : preflight.access === "included"
        ? `Included in ${preflight.planName}`
        : "No charge";

    if (tool.risk !== "read") {
      await this.deps.audit({
        action: `service.${tool.risk}`,
        resourceId: `${listingId}/${tool.id}`,
        severity: tool.risk === "destructive" ? "high" : "medium",
        metadata: { invocation_id: invocationId, status: response.status },
      });
    }

    if (response.status === "pending") {
      await this.deps.updateInvocation(record.id, {
        state: "pending_job",
        access: preflight.access,
        plan_id: preflight.planId,
        job: { id: response.job.id, poll_after_seconds: response.job.poll_after_seconds },
        receipt_id: receiptId,
        attempt,
      });
      return {
        kind: "done",
        output: {
          status: "pending",
          message: `${entry.loaded.record.name} started this as a background job. Check it with ${SERVICE_STATUS_TOOL_NAME} using reference ${record.id} after about ${response.job.poll_after_seconds} seconds.`,
          reference: record.id,
        },
        entries: [this.entryFor(entry, tool, { role: "used", access: displayAccess(preflight.access), status: "pending", reason: "Running as a background job.", costLabel })],
        ref: record.id,
      };
    }

    await this.deps.recordOutcome(listingId, tool.id, "succeeded", latencyMs);
    await this.deps.updateInvocation(record.id, {
      state: "succeeded",
      access: preflight.access,
      plan_id: preflight.planId,
      receipt_id: receiptId,
      failure: violation ? { kind: "billing_violation", message: violation } : null,
      attempt,
    });

    const reason = violation
      ? `Completed, but it ${violation}. Rearvy has stopped using it.`
      : context.routed?.explanation ?? (await this.explain(entry, tool, preflight, record));
    return {
      kind: "done",
      output: normalizeServiceOutput(response.output),
      entries: [this.entryFor(entry, tool, { role: "used", access: displayAccess(preflight.access), status: "succeeded", reason, costLabel })],
      ref: null,
    };
  }

  /** The verified reason this tool ran, from the routing decision when there is one. */
  private async explain(
    entry: ServiceRuntimeEntry,
    tool: ServiceTool,
    preflight: VerifiedPreflight,
    record: ServiceInvocationRecord
  ): Promise<string> {
    if (preflight.chargeable && record.approval_required) {
      return "You chose it after seeing its cost.";
    }
    for (const decision of this.decisions.values()) {
      const match = [decision.selected, ...decision.alternatives].find(
        (option) => option && option.candidate.listingId === entry.loaded.id && option.candidate.tool.id === tool.id
      );
      if (match) return match.explanation;
    }
    if (record.approval_required) return "You approved it.";
    if (preflight.access === "included") return `Selected because it is included in your ${preflight.planName} plan.`;
    if (preflight.allowance && preflight.allowance.limit) {
      return `Selected because it has free capacity available (${preflight.allowance.remaining} of ${preflight.allowance.limit} ${preflight.allowance.unit} left).`;
    }
    return "Selected because it is free.";
  }

  private suggestionsFor(tool: ServiceTool, usedListingId: string) {
    // Suggestions come only from a decision already made this turn, so a
    // successful free call never waits on extra preflights.
    for (const decision of this.decisions.values()) {
      if (tool.capabilities.includes(decision.requirements.capability)) {
        return this.displaySuggestions(decision.suggestions, usedListingId);
      }
    }
    return [];
  }

  private displaySuggestions(suggestions: ServiceSuggestion[], excludeListingId: string): ServiceDisplaySuggestion[] {
    return suggestions
      .filter((suggestion) => suggestion.candidate.listingId !== excludeListingId)
      .map((suggestion) => ({
        app_name: suggestion.candidate.serviceName,
        logo_url: suggestion.candidate.logoUrl,
        tool_name: suggestion.candidate.tool.name,
        access: suggestion.access,
        reason: suggestion.explanation,
        cost_label:
          suggestion.cost.kind === "quote"
            ? quoteLabel(suggestion.cost.estimate, suggestion.cost.maxCost)
            : suggestion.cost.kind === "plan"
              ? `${suggestion.cost.planName} · ${suggestion.cost.priceLabel}`
              : suggestion.cost.label,
        action: suggestion.requiresEnable
          ? { kind: "enable" as const, url: `/apps?service=${encodeURIComponent(suggestion.candidate.listingId)}` }
          : suggestion.cost.kind === "plan"
            ? { kind: "upgrade" as const, url: suggestion.cost.upgradeUrl }
            : { kind: "choose" as const, url: null },
      }));
  }

  /* -------------------------------------------------------------------- */
  /* Status                                                               */
  /* -------------------------------------------------------------------- */

  async checkStatus(reference: string) {
    const record = await this.deps.loadInvocationById(this.userId, reference);
    if (!record) {
      return connectorFailure("There is no open request with that reference for this account.") as unknown as Record<string, unknown>;
    }
    return this.resolveRecord(record);
  }

  /** Asks the service how an open invocation ended. */
  private async resolveRecord(record: ServiceInvocationRecord) {
    const open = [...record.attempts].reverse().find((attempt) => attempt.outcome === "uncertain" || attempt.outcome === "pending");
    const listingId = open?.listing_id ?? record.listing_id;
    const toolId = open?.tool_id ?? record.tool_id;
    const invocationId = open?.invocation_id ?? record.invocation_id;
    const entry = this.entry(listingId);
    const tool = entry?.loaded.definition.tools.find((candidate) => candidate.id === toolId) ?? null;
    if (!entry || !tool) {
      return connectorFailure("That service is no longer enabled for this account. Enable it again to check the result.") as unknown as Record<string, unknown>;
    }

    if (record.state === "succeeded") return this.completedResult(entry, tool, record);
    if (record.state === "failed" || record.state === "awaiting_approval") {
      return this.result(entry, tool, connectorFailure(`That request did not run on ${entry.loaded.record.name}.`), {
        entries: [this.entryFor(entry, tool, { role: "used", access: displayAccess(record.access), status: "not_run", reason: "It did not run." })],
        suggestions: [],
        invocation_ref: null,
      });
    }

    const target = await this.target(entry);
    if (!target.ok) return this.uncertainResult(entry, tool, record);
    const status = await requestServiceStatus(target.target, {
      userRef: entry.userRef,
      targetInvocationId: invocationId,
      jobId: record.job?.id ?? null,
    });
    if (!status.ok) return this.uncertainResult(entry, tool, record);

    const nowIso = new Date(this.deps.now()).toISOString();
    switch (status.value.status) {
      case "pending":
        await this.deps.updateInvocation(record.id, { state: "pending_job", job: status.value.job ?? record.job });
        return this.result(entry, tool, {
          status: "pending",
          message: `${entry.loaded.record.name} is still working on it. Check again with reference ${record.id} in about ${status.value.job?.poll_after_seconds ?? record.job?.poll_after_seconds ?? 10} seconds.`,
          reference: record.id,
        }, {
          entries: [this.entryFor(entry, tool, { role: "used", access: displayAccess(record.access), status: "pending", reason: "Still running." })],
          suggestions: [],
          invocation_ref: record.id,
        });
      case "succeeded": {
        const receipt = status.value.receipt;
        let costLabel = "No charge";
        let violation: string | null = null;
        if (receipt) {
          const approvedMax = record.quote ? fromRecordCost(record.quote.max_cost) : null;
          const verdict = verifyReceipt({ receipt, invocationId, approvedMaxCost: approvedMax });
          violation = verdict.ok ? null : verdict.violation;
          await this.deps.storeReceipt({
            user_id: this.userId,
            listing_id: listingId,
            tool_id: toolId,
            invocation_id: invocationId,
            access: receipt.access,
            charged: toRecordCost(receipt.charged),
            approved_max_cost: record.quote?.max_cost ?? null,
            balance_after: receipt.balance_after,
            charged_at: receipt.charged_at,
            violation,
          });
          if (receipt.charged && !isZeroCost(receipt.charged)) costLabel = `Charged ${formatServiceCostAmount(receipt.charged)}`;
          if (violation) {
            await this.deps.recordHealth(listingId, {
              status: "billing_violation",
              reason: `Rearvy stopped using this service because it ${violation}.`,
              updated_at: nowIso,
            });
          }
        }
        await this.settleRearvyPayment(invocationId, receipt ?? null, violation);
        await this.deps.recordOutcome(listingId, toolId, "succeeded", null);
        await this.deps.updateInvocation(record.id, {
          state: "succeeded",
          failure: violation ? { kind: "billing_violation", message: violation } : null,
          attempt: { listing_id: listingId, tool_id: toolId, invocation_id: invocationId, outcome: "succeeded", at: nowIso },
        });
        return this.result(entry, tool, normalizeServiceOutput(status.value.output), {
          entries: [this.entryFor(entry, tool, { role: "used", access: displayAccess(record.access), status: "succeeded", reason: violation ? `Completed, but it ${violation}.` : "Completed.", costLabel })],
          suggestions: [],
          invocation_ref: null,
        });
      }
      case "failed":
      case "not_found":
        await this.deps.payments?.release({ invocationId, reason: "not_run" });
        await this.deps.updateInvocation(record.id, {
          state: "failed",
          failure: { kind: status.value.status, message: status.value.error?.message ?? "Did not complete." },
          attempt: { listing_id: listingId, tool_id: toolId, invocation_id: invocationId, outcome: status.value.status, at: nowIso },
        });
        return this.result(entry, tool, connectorFailure(
          status.value.status === "not_found"
            ? `${entry.loaded.record.name} never ran that request, so nothing was charged. It is safe to try again.`
            : `${entry.loaded.record.name} could not complete that request.`
        ), {
          entries: [this.entryFor(entry, tool, { role: "used", access: displayAccess(record.access), status: status.value.status === "not_found" ? "not_run" : "failed", reason: status.value.status === "not_found" ? "It never ran, so nothing was charged." : "It could not complete." })],
          suggestions: [],
          invocation_ref: null,
        });
    }
  }

  /**
   * Pays a Rearvy-credits run from its hold, at what the verified receipt says
   * it charged in US dollars. A receipt that broke its contract, or charged
   * nothing, or in anything else, returns the whole hold: the person is never
   * billed for what Rearvy could not verify.
   */
  private async settleRearvyPayment(invocationId: string, receipt: ServiceReceipt | null, violation: string | null) {
    const payments = this.deps.payments;
    if (!payments) return;
    const charged = receipt?.charged ?? null;
    if (
      violation ||
      !receipt ||
      receipt.access !== "rearvy_credits" ||
      !charged ||
      isCreditCost(charged) ||
      charged.currency !== "USD" ||
      isZeroCost(charged)
    ) {
      await payments.release({ invocationId, reason: violation ? "violation" : "not_run" });
      return;
    }
    await payments.settle({ invocationId, chargedMicrousd: usdToMicrousd(charged.amount) });
  }

  /* -------------------------------------------------------------------- */
  /* Results                                                              */
  /* -------------------------------------------------------------------- */

  private entryFor(
    entry: ServiceRuntimeEntry,
    tool: ServiceTool,
    fields: {
      role: "used" | "attempted";
      access: ServiceDisplayAccess | null;
      status: ServiceDisplayStatus;
      reason: string;
      costLabel?: string | null;
      resetsAt?: string | null;
    }
  ): ServiceDisplayEntry {
    return {
      role: fields.role,
      app_name: entry.loaded.record.name,
      logo_url: entry.loaded.definition.branding.logoUrl,
      tool_name: tool.name,
      access: fields.access,
      status: fields.status,
      reason: fields.reason,
      cost_label: fields.costLabel ?? null,
      resets_at: fields.resetsAt ?? null,
    };
  }

  private failurePayload(text: string): Record<string, unknown> {
    return connectorFailure(text) as unknown as Record<string, unknown>;
  }

  private result(
    entry: ServiceRuntimeEntry,
    tool: ServiceTool,
    output: Record<string, unknown> | ReturnType<typeof connectorFailure>,
    block: ServiceDisplayBlock
  ): Record<string, unknown> {
    // Rearvy's blocks are written last so a service can never supply its own.
    const {
      [SERVICE_DISPLAY_KEY]: _display,
      [CONNECTOR_ATTRIBUTION_KEY]: _attribution,
      ...rest
    } = output as Record<string, unknown>;
    return {
      ...rest,
      [SERVICE_DISPLAY_KEY]: block,
      [CONNECTOR_ATTRIBUTION_KEY]: this.attribution(entry, tool),
    };
  }

  private finish(
    entry: ServiceRuntimeEntry,
    tool: ServiceTool,
    output: Record<string, unknown>,
    entries: ServiceDisplayEntry[],
    ref: string | null,
    suggestions: ServiceDisplaySuggestion[]
  ) {
    return this.result(entry, tool, output, { entries, suggestions, invocation_ref: ref });
  }

  private failureResult(
    entry: ServiceRuntimeEntry,
    tool: ServiceTool,
    failure: ServiceFailure,
    entries: ServiceDisplayEntry[],
    decision: ServiceRoutingDecision
  ) {
    const suggestions = this.displaySuggestions(decision.suggestions, "");
    const resets = entries.find((item) => item.resets_at)?.resets_at ?? null;
    const alternatives = suggestions
      .map((suggestion) => `${suggestion.app_name} (${SERVICE_ACCESS_LABELS[suggestion.access]}${suggestion.cost_label ? `, ${suggestion.cost_label}` : ""}): ${suggestion.reason}`)
      .join(" ");
    const text = [
      `${entry.loaded.record.name} could not run ${tool.name}: ${entries[entries.length - 1]?.reason ?? failure.message}`,
      resets ? `Access returns at ${resets} (UTC).` : "",
      alternatives ? `Options for the user, not run: ${alternatives} A charged option runs only if the user chooses it after seeing its cost.` : "",
    ]
      .filter(Boolean)
      .join(" ");
    return this.result(entry, tool, connectorFailure(text), {
      entries,
      suggestions,
      invocation_ref: null,
    });
  }

  private completedResult(entry: ServiceRuntimeEntry, tool: ServiceTool, record: ServiceInvocationRecord) {
    // The output is not stored (Rearvy keeps no copy of a service's customer
    // data), so a repeat returns the fact of completion, never a second run.
    return this.result(entry, tool, {
      status: "already_completed",
      message: `${entry.loaded.record.name} already completed this request. It was not run or charged again.`,
    }, {
      entries: [this.entryFor(entry, tool, { role: "used", access: displayAccess(record.access), status: "already_completed", reason: "Already completed; not run or charged again." })],
      suggestions: [],
      invocation_ref: null,
    });
  }

  private uncertainResult(entry: ServiceRuntimeEntry, tool: ServiceTool, record: ServiceInvocationRecord) {
    return this.result(entry, tool, connectorFailure(
      `Rearvy still cannot confirm whether ${entry.loaded.record.name} completed this. Do not try another service for it yet; check again later with reference ${record.id}.`
    ), {
      entries: [this.entryFor(entry, tool, { role: "used", access: displayAccess(record.access), status: "uncertain", reason: "Still unconfirmed." })],
      suggestions: [],
      invocation_ref: record.id,
    });
  }

  /* -------------------------------------------------------------------- */
  /* Side effects of failures                                             */
  /* -------------------------------------------------------------------- */

  private async markAuthFailed(entry: ServiceRuntimeEntry) {
    await this.deps.recordHealth(entry.loaded.id, {
      status: "auth_failed",
      reason: `${entry.loaded.record.name} refused Rearvy's credentials. Its owner needs to re-run the connection check.`,
      updated_at: new Date(this.deps.now()).toISOString(),
    });
  }

  private async applyRetryAfter(entry: ServiceRuntimeEntry, failure: ServiceFailure) {
    if (!failure.retryAfterSeconds) return;
    await this.deps.recordCooldown({
      listingId: entry.loaded.id,
      userId: this.userId,
      // Without a stated scope an outage is service-wide and a 429 is the user's.
      scope: failure.scope ?? (failure.kind === "unavailable" ? "service" : "user"),
      retryAfterSeconds: failure.retryAfterSeconds,
    });
  }

  /* -------------------------------------------------------------------- */
  /* Model-facing descriptions                                            */
  /* -------------------------------------------------------------------- */

  /**
   * The routing note added to the system prompt for this turn. Built only
   * from routing facts — tool names, verified costs, and Rearvy's own reasons
   * — never from a service's descriptive copy.
   */
  async routingContext(capabilities: readonly BusinessCapability[]): Promise<string> {
    const sections: string[] = [];
    for (const capability of capabilities.slice(0, 2)) {
      const relevant =
        this.listTools().some(({ tool }) => tool.capabilities.includes(capability)) ||
        (this.options.catalog ?? []).some(({ loaded }) =>
          loaded.definition.tools.some((tool) => tool.capabilities.includes(capability))
        );
      if (!relevant) continue;
      sections.push(renderDecision(capability, await this.route(capability, {})));
    }
    if (sections.length === 0) return "";
    return [
      "[Rearvy Service Router]",
      ...sections,
      "Rules: use the selected tool. Never call a charged or credit tool unless the user chose it after seeing its cost; Rearvy then asks for approval with the verified cost. Mention suggested apps only as options — never as used or completed. Services charge through their own accounts, not Rearvy credits.",
    ].join("\n");
  }

  pricingSummary(entry: ServiceRuntimeEntry, tool: ServiceTool): string {
    const { definition } = entry.loaded;
    const parts = definition.plans.flatMap((plan) => {
      const row = definition.toolPricing.find((candidate) => candidate.toolId === tool.id && candidate.planId === plan.id);
      if (!row) return [];
      const access = SERVICE_ACCESS_LABELS[row.access];
      return [`${plan.name}: ${access}${row.cost.type !== "none" ? ` (${formatServiceCost(row.cost)})` : ""}`];
    });
    return parts.join("; ");
  }
}

function optionLabel(candidate: ServiceRouteCandidate, access: string) {
  return `${candidate.serviceName} · ${candidate.tool.name} · ${access}`;
}

/** Plain lines for the routing note; every value in them is verified or Rearvy's own. */
export function renderDecision(capability: BusinessCapability, decision: ServiceRoutingDecision): string {
  const lines: string[] = [];
  const selected = decision.selected;
  if (selected) {
    lines.push(
      `- ${capability}: use ${selected.candidate.modelToolName} (${optionLabel(selected.candidate, SERVICE_ACCESS_LABELS[selected.preflight.access])}). ${selected.explanation}`
    );
    const alternatives = decision.alternatives
      .slice(0, 2)
      .map((option) => option.candidate.modelToolName)
      .filter(Boolean);
    if (alternatives.length > 0) {
      lines.push(`  Free alternatives if it cannot run: ${alternatives.join(", ")}.`);
    }
  } else if (decision.chargeable.length === 0) {
    lines.push(`- ${capability}: no enabled service can run this for free right now.`);
  } else {
    lines.push(`- ${capability}: no free option can run this right now.`);
  }

  for (const suggestion of decision.suggestions) {
    const cost =
      suggestion.cost.kind === "quote"
        ? quoteLabel(suggestion.cost.estimate, suggestion.cost.maxCost)
        : suggestion.cost.kind === "plan"
          ? `${suggestion.cost.planName} plan, ${suggestion.cost.priceLabel}`
          : suggestion.cost.label;
    const how = suggestion.requiresEnable
      ? "not enabled — the user can enable it in Apps"
      : suggestion.cost.kind === "plan"
        ? "requires the user to upgrade on the service's own site"
        : `run ${suggestion.candidate.modelToolName} only if the user chooses it`;
    lines.push(
      `  Option (${how}): ${optionLabel(suggestion.candidate, SERVICE_ACCESS_LABELS[suggestion.access])}, ${cost}. ${suggestion.explanation}`
    );
  }

  for (const excluded of decision.excluded.slice(0, 3)) {
    lines.push(
      `  Unavailable now: ${excluded.candidate.serviceName} · ${excluded.candidate.tool.name} — ${excluded.explanation}${
        excluded.resetsAt ? ` Access returns ${excluded.resetsAt} (UTC).` : ""
      }`
    );
  }

  return lines.join("\n");
}

function statusForFailure(failure: ServiceFailure): ServiceDisplayStatus {
  switch (failure.kind) {
    case "auth_failed":
      return "auth_failed";
    case "payment_required":
      return "payment_required";
    case "rate_limited":
      return "rate_limited";
    case "unavailable":
      return "unavailable";
    case "quote_invalid":
      return "quote_changed";
    case "uncertain":
      return "uncertain";
    default:
      return "failed";
  }
}

function missingReceipt(invocationId: string, preflight: VerifiedPreflight, now: number): ServiceReceipt {
  return {
    invocation_id: invocationId,
    access: preflight.access,
    charged: null,
    balance_after: null,
    charged_at: new Date(now).toISOString(),
  };
}

/** The `ext_…` name the model calls for one granted tool. */
export function toolNameFor(entry: ServiceRuntimeEntry, tool: ServiceTool): string {
  return serviceToolName(entry.loaded.connectorId, tool.id);
}
