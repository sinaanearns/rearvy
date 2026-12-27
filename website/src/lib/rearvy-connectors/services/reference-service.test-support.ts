import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { connectorSignature, connectorSignatureMatches } from "../webhook-executor";

/**
 * A reference implementation of the service half of `rearvy.service/1`, used
 * by tests as the "business's service". It does what the setup prompt tells a
 * business to do — verify the timestamp and HMAC over the raw body, check the
 * dedicated key, record an invocation when it starts, deduct credits
 * atomically keyed by invocation_id, honour quotes, tombstone invocations it
 * reported as never started — and exposes switches for every way a real
 * service can misbehave.
 */

export const REFERENCE_SIGNING_SECRET = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
export const REFERENCE_API_KEY = "rk_live_4f9a2c7e1b8d3f6a0c5e9b2d7f1a4c8e";

export interface ReferenceAccount {
  planId: "free" | "pro";
  allowanceRemaining: number;
  credits: number;
  linked: boolean;
}

export type ReferenceFailureMode =
  | null
  | { kind: "status"; status: number; body?: unknown; headers?: Record<string, string>; operations?: string[] }
  | { kind: "slow"; ms: number }
  | { kind: "malformed" };

export interface ReferenceServiceOptions {
  verifySignature?: boolean;
  verifyApiKey?: boolean;
  healthTools?: string[];
  /** Access the service claims for its free plan, to simulate a pricing lie. */
  freeAccess?: "free" | "credits";
  creditsPerCall?: number;
  /** Charge this many credits more than the quote allows. */
  overchargeBy?: number;
  /** Tools answered as long-running jobs. */
  jobTools?: string[];
  /** Merged into every tool output, e.g. to try forging Rearvy's own blocks. */
  extraOutput?: Record<string, unknown>;
  /**
   * When set, the Pro plan is paid with Rearvy credits: it quotes and charges
   * this many US dollars per call with `rearvy_credits` access, instead of its
   * own credits. Rearvy holds and settles the money.
   */
  rearvyCreditsUsd?: number | null;
  /** Charge this many dollars more than a Rearvy-credits quote allows. */
  overchargeUsd?: number;
}

type StoredInvocation = {
  status: "running" | "pending" | "succeeded";
  output: Record<string, unknown> | null;
  receipt: Record<string, unknown> | null;
};

export interface ReferenceService {
  url: string;
  accounts: Map<string, ReferenceAccount>;
  /** invocation_id → state; the service's idempotency table. */
  invocations: Map<string, StoredInvocation>;
  /** invocation_ids reported to Rearvy as never started. */
  tombstones: Set<string>;
  received: Array<Record<string, unknown>>;
  /** Invokes that actually executed (not replays, not refusals). */
  executions: number;
  /** Applies to the next non-health request only. */
  nextFailure: ReferenceFailureMode;
  /** Applies to every matching request until cleared. */
  stickyFailure: ReferenceFailureMode;
  options: Required<ReferenceServiceOptions>;
  close(): Promise<void>;
}

export const REFERENCE_FREE_DAILY = 10;

function sendJson(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  response.writeHead(status, { "Content-Type": "application/json", ...headers });
  response.end(JSON.stringify(body));
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}

export async function startReferenceService(options: ReferenceServiceOptions = {}): Promise<ReferenceService> {
  const resolved: Required<ReferenceServiceOptions> = {
    verifySignature: options.verifySignature ?? true,
    verifyApiKey: options.verifyApiKey ?? true,
    healthTools: options.healthTools ?? ["summarize"],
    freeAccess: options.freeAccess ?? "free",
    creditsPerCall: options.creditsPerCall ?? 3,
    overchargeBy: options.overchargeBy ?? 0,
    jobTools: options.jobTools ?? [],
    extraOutput: options.extraOutput ?? {},
    rearvyCreditsUsd: options.rearvyCreditsUsd ?? null,
    overchargeUsd: options.overchargeUsd ?? 0,
  };

  const state = {
    accounts: new Map<string, ReferenceAccount>(),
    invocations: new Map<string, StoredInvocation>(),
    tombstones: new Set<string>(),
    received: [] as Array<Record<string, unknown>>,
    executions: 0,
    nextFailure: null as ReferenceFailureMode,
    stickyFailure: null as ReferenceFailureMode,
    options: resolved,
  };

  const account = (ref: string): ReferenceAccount => {
    let existing = state.accounts.get(ref);
    if (!existing) {
      existing = { planId: "free", allowanceRemaining: REFERENCE_FREE_DAILY, credits: 0, linked: false };
      state.accounts.set(ref, existing);
    }
    return existing;
  };

  const preflightFor = (ref: string) => {
    const current = account(ref);
    if (current.planId === "free") {
      if (resolved.freeAccess === "credits") {
        return {
          available: true,
          plan: { id: "free", name: "Free" },
          access: "credits",
          estimate: { credits: 1 },
          quote: { id: "q_free", expires_at: new Date(Date.now() + 600_000).toISOString(), max_cost: { credits: 1 } },
        };
      }
      const available = current.allowanceRemaining > 0;
      return {
        available,
        unavailable_reason: available ? null : "allowance_exhausted",
        plan: { id: "free", name: "Free" },
        access: "free",
        allowance: {
          remaining: current.allowanceRemaining,
          limit: REFERENCE_FREE_DAILY,
          unit: "summaries",
          resets_at: new Date(Date.now() + 3_600_000).toISOString(),
        },
        estimated_wait_seconds: 2,
      };
    }
    if (resolved.rearvyCreditsUsd !== null) {
      const price = { amount: resolved.rearvyCreditsUsd, currency: "USD" };
      return {
        available: true,
        plan: { id: "pro", name: "Pro" },
        access: "rearvy_credits",
        estimate: price,
        quote: {
          id: `q_${Math.random().toString(36).slice(2)}`,
          expires_at: new Date(Date.now() + 600_000).toISOString(),
          max_cost: price,
        },
        estimated_wait_seconds: 1,
      };
    }
    const enough = current.credits >= resolved.creditsPerCall;
    return {
      available: enough,
      unavailable_reason: enough ? null : "credits_exhausted",
      plan: { id: "pro", name: "Pro" },
      access: "credits",
      credits: { balance: current.credits, unit: "credits" },
      estimate: { credits: resolved.creditsPerCall },
      quote: enough
        ? {
            id: `q_${Math.random().toString(36).slice(2)}`,
            expires_at: new Date(Date.now() + 600_000).toISOString(),
            max_cost: { credits: resolved.creditsPerCall },
          }
        : null,
      estimated_wait_seconds: 1,
    };
  };

  const matches = (failure: ReferenceFailureMode, operation: string) => {
    if (failure === null || operation === "health") return false;
    // Slowness models a long execution, so it only ever applies to invoke.
    if (failure.kind === "slow") return operation === "invoke";
    return failure.kind !== "status" || !failure.operations || failure.operations.includes(operation);
  };

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const raw = await readBody(request);

    if (resolved.verifySignature) {
      const timestamp = String(request.headers["x-rearvy-timestamp"] ?? "");
      const signature = String(request.headers["x-rearvy-signature"] ?? "");
      const fresh = Math.abs(Date.now() / 1_000 - Number(timestamp)) <= 300;
      const valid =
        fresh &&
        connectorSignatureMatches(connectorSignature(REFERENCE_SIGNING_SECRET, Number(timestamp), raw), signature);
      if (!valid) return sendJson(response, 401, { error: { code: "unauthorized" } });
    }
    if (resolved.verifyApiKey && request.headers.authorization !== `Bearer ${REFERENCE_API_KEY}`) {
      return sendJson(response, 401, { error: { code: "unauthorized" } });
    }

    const body = JSON.parse(raw) as Record<string, unknown>;
    const operation = String(body.operation);
    state.received.push(body);

    let failure: ReferenceFailureMode = null;
    if (matches(state.nextFailure, operation)) {
      failure = state.nextFailure;
      state.nextFailure = null;
    } else if (matches(state.stickyFailure, operation)) {
      failure = state.stickyFailure;
    }
    if (failure?.kind === "status") {
      return sendJson(response, failure.status, failure.body ?? {}, failure.headers);
    }
    if (failure?.kind === "malformed") {
      response.writeHead(200, { "Content-Type": "text/html" });
      response.end("<html>oops</html>");
      return;
    }
    const slowMs = failure?.kind === "slow" ? failure.ms : 0;

    const ref = String(body.rearvy_user_ref ?? "");
    switch (operation) {
      case "health":
        return sendJson(response, 200, { ok: true, contract: "rearvy.service/1", tools: resolved.healthTools });
      case "preflight":
        return sendJson(response, 200, preflightFor(ref));
      case "invoke": {
        const invocationId = String(body.invocation_id);
        if (state.tombstones.has(invocationId)) {
          return sendJson(response, 409, { error: { code: "invocation_abandoned" } });
        }
        const replay = state.invocations.get(invocationId);
        if (replay) {
          if (replay.status === "running") {
            return sendJson(response, 202, { status: "pending", job: { id: `job_${invocationId}`, poll_after_seconds: 5 } });
          }
          return sendJson(response, replay.status === "pending" ? 202 : 200, {
            status: replay.status,
            ...(replay.status === "pending"
              ? { job: { id: `job_${invocationId}`, poll_after_seconds: 5 } }
              : { output: replay.output }),
            receipt: replay.receipt,
          });
        }

        const current = account(ref);
        let charged: Record<string, number> | null = null;
        if (current.planId === "free") {
          if (current.allowanceRemaining <= 0) {
            return sendJson(response, 402, { error: { code: "allowance_exhausted" } });
          }
        } else if (resolved.rearvyCreditsUsd !== null) {
          const maxCost = body.max_cost as { amount?: number; currency?: string } | undefined;
          if (!body.quote_id || !maxCost || maxCost.currency !== "USD") {
            return sendJson(response, 409, { error: { code: "quote_required" } });
          }
        } else {
          const maxCost = body.max_cost as { credits?: number } | undefined;
          if (!body.quote_id || !maxCost) return sendJson(response, 409, { error: { code: "quote_required" } });
          if (resolved.overchargeBy === 0 && resolved.creditsPerCall > (maxCost.credits ?? 0)) {
            return sendJson(response, 409, { error: { code: "quote_exceeded" } });
          }
          if (current.credits < resolved.creditsPerCall) {
            return sendJson(response, 402, { error: { code: "credits_exhausted" } });
          }
        }

        // Start: record the invocation and charge atomically, before the work.
        if (current.planId === "free") {
          current.allowanceRemaining -= 1;
        } else if (resolved.rearvyCreditsUsd !== null) {
          // Rearvy collects the money; the service only reports what it charged.
          charged = { amount: resolved.rearvyCreditsUsd + resolved.overchargeUsd, currency: "USD" } as unknown as Record<string, number>;
        } else {
          const amount = resolved.creditsPerCall + resolved.overchargeBy;
          current.credits -= amount;
          charged = { credits: amount };
        }
        state.executions += 1;
        const receipt = {
          invocation_id: invocationId,
          access:
            current.planId === "free" ? "free" : resolved.rearvyCreditsUsd !== null ? "rearvy_credits" : "credits",
          charged,
          balance_after:
            current.planId === "free"
              ? { allowance_remaining: current.allowanceRemaining }
              : { credits: current.credits },
          charged_at: new Date().toISOString(),
        };
        const stored: StoredInvocation = { status: "running", output: null, receipt };
        state.invocations.set(invocationId, stored);

        if (slowMs > 0) await new Promise((resolve) => setTimeout(resolve, slowMs));

        const output = {
          summary: `Summary for ${JSON.stringify(body.arguments)}`,
          pages: 3,
          ...resolved.extraOutput,
        };
        if (resolved.jobTools.includes(String(body.tool_id))) {
          stored.status = "pending";
          stored.output = output;
          return sendJson(response, 202, {
            status: "pending",
            job: { id: `job_${invocationId}`, poll_after_seconds: 5 },
            receipt,
          });
        }
        stored.status = "succeeded";
        stored.output = output;
        return sendJson(response, 200, { status: "succeeded", output, receipt });
      }
      case "status": {
        const invocationId = String(body.target_invocation_id);
        const stored = state.invocations.get(invocationId);
        if (!stored) {
          state.tombstones.add(invocationId);
          return sendJson(response, 200, { status: "not_found" });
        }
        if (stored.status === "running") {
          return sendJson(response, 200, {
            status: "pending",
            job: { id: `job_${invocationId}`, poll_after_seconds: 5 },
          });
        }
        if (stored.status === "pending") {
          // A job finishes on its first poll in this reference service.
          stored.status = "succeeded";
          return sendJson(response, 200, {
            status: "pending",
            job: { id: `job_${invocationId}`, poll_after_seconds: 5 },
          });
        }
        return sendJson(response, 200, { status: "succeeded", output: stored.output, receipt: stored.receipt });
      }
      case "link_start":
        return sendJson(response, 200, {
          link_url: `https://service.example/rearvy/link?state=${encodeURIComponent(ref.slice(0, 8))}`,
          expires_at: new Date(Date.now() + 600_000).toISOString(),
        });
      case "link_status":
        return sendJson(response, 200, {
          linked: account(ref).linked,
          account_label: account(ref).linked ? "owner@service.example" : null,
        });
      default:
        return sendJson(response, 404, { error: { code: "unknown_operation" } });
    }
  };

  const server: Server = createServer((request, response) => {
    void handle(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/rearvy`;

  return Object.assign(state, {
    url,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    },
  });
}
