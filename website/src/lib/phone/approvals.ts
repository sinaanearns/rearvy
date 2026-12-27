import { normalizeBusinessId } from "../business-accounts/ids";
import type { CallPurpose } from "./compliance";
import type { OutboundCallInput, OutboundCallResult } from "./service";

/**
 * Calls the assistant was not confident enough to place alone wait here for the
 * owner. Approving a call does not skip any legal check: the call is run through
 * the compliance gate again at that moment with fresh facts (the recipient's
 * local hour, consent, opt-outs), so a request that sat overnight is refused
 * if it would now be outside calling hours.
 */

export const REQUEST_TTL_MS = 24 * 3_600_000;

export type CallRequestStatus = "pending" | "placed" | "rejected" | "expired" | "refused" | "failed";

export interface CallRequestRecord {
  id: string;
  businessId: string;
  assistantId: string;
  to: string;
  purpose: CallPurpose;
  status: CallRequestStatus;
  /** Why it needed approval, or why it ended as it did. */
  reasons: string[];
  /** Everything needed to run the call again, minus the facts that must be fresh. */
  input: Omit<OutboundCallInput, "recipientLocalHour" | "onDoNotCallRegister" | "hasConsent" | "optedOut" | "ownerApproved">;
  createdAt: string;
  expiresAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  carrierRequestId: string | null;
}

export interface CallRequestStore {
  get(id: string): Promise<CallRequestRecord | null>;
  listByBusiness(businessId: string): Promise<CallRequestRecord[]>;
  save(record: CallRequestRecord): Promise<void>;
}

export class ApprovalError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "ApprovalError";
  }
}

type Audit = (event: { action: string; resourceId: string; metadata?: Record<string, unknown> }) => Promise<void>;

export function createCallApprovals(deps: {
  store: CallRequestStore;
  placeCall: (input: OutboundCallInput) => Promise<OutboundCallResult>;
  audit: Audit;
  newId: () => string;
  now?: () => Date;
  /** Tells the owner a call is waiting. A failure here never stops the request being queued. */
  notifyOwner?: (record: CallRequestRecord) => Promise<void>;
}) {
  const clock = () => (deps.now ? deps.now() : new Date());

  async function load(businessIdInput: string, id: string): Promise<CallRequestRecord> {
    const businessId = normalizeBusinessId(businessIdInput);
    const record = await deps.store.get(id);
    // Another business's request looks like it does not exist.
    if (!record || record.businessId !== businessId) throw new ApprovalError("Request not found.", 404);
    return record;
  }

  return {
    /** Queues a call for approval. The same pending request for the same assistant and number is not duplicated. */
    async enqueue(input: { request: CallRequestRecord["input"]; reasons: string[] }): Promise<CallRequestRecord> {
      const businessId = input.request.business.id;
      const now = clock();
      const existing = (await deps.store.listByBusiness(businessId)).find(
        (record) =>
          record.status === "pending" &&
          Date.parse(record.expiresAt) > now.getTime() &&
          record.assistantId === input.request.assistant.id &&
          record.to === input.request.to &&
          record.purpose === input.request.purpose
      );
      if (existing) return existing;

      const record: CallRequestRecord = {
        id: deps.newId(),
        businessId,
        assistantId: input.request.assistant.id,
        to: input.request.to,
        purpose: input.request.purpose,
        status: "pending",
        reasons: input.reasons,
        input: input.request,
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + REQUEST_TTL_MS).toISOString(),
        decidedAt: null,
        decidedBy: null,
        carrierRequestId: null,
      };
      await deps.store.save(record);
      await deps.audit({
        action: "call.approval_requested",
        resourceId: record.assistantId,
        metadata: { businessId, requestId: record.id, purpose: record.purpose },
      });
      try {
        await deps.notifyOwner?.(record);
      } catch {
        // The request is queued and shows on the Phone page even if the alert could not be sent.
      }
      return record;
    },

    /** Pending requests that have not expired. Expired ones are marked as such. */
    async listPending(businessIdInput: string): Promise<CallRequestRecord[]> {
      const businessId = normalizeBusinessId(businessIdInput);
      const now = clock();
      const pending: CallRequestRecord[] = [];
      for (const record of await deps.store.listByBusiness(businessId)) {
        if (record.status !== "pending") continue;
        if (Date.parse(record.expiresAt) <= now.getTime()) {
          await deps.store.save({ ...record, status: "expired", decidedAt: now.toISOString() });
          continue;
        }
        pending.push(record);
      }
      return pending;
    },

    /**
     * Owner approves: the call is placed through the normal gate with owner
     * approval and fresh facts. If the gate refuses, the request ends as refused
     * with the reasons, and nothing is dialled.
     */
    async approve(input: {
      businessId: string;
      id: string;
      decidedBy: string;
      fresh: { recipientLocalHour: number; hasConsent: boolean; onDoNotCallRegister: boolean | null; optedOut?: boolean };
    }): Promise<{ record: CallRequestRecord; result: OutboundCallResult }> {
      const record = await load(input.businessId, input.id);
      const now = clock();
      if (record.status !== "pending") throw new ApprovalError("This request has already been dealt with.", 409);
      if (Date.parse(record.expiresAt) <= now.getTime()) {
        const expired = { ...record, status: "expired" as const, decidedAt: now.toISOString() };
        await deps.store.save(expired);
        throw new ApprovalError("This request expired. The assistant can ask again.", 410);
      }

      const result = await deps.placeCall({ ...record.input, ...input.fresh, ownerApproved: true });
      const status: CallRequestStatus =
        result.status === "placed" ? "placed" : result.status === "failed" ? "failed" : "refused";
      const reasons =
        result.status === "refused" || result.status === "needs-approval"
          ? result.reasons
          : result.status === "capped"
            ? [result.blockedBy]
            : result.status === "failed"
              ? [result.message]
              : record.reasons;
      const decided: CallRequestRecord = {
        ...record,
        status,
        reasons,
        decidedAt: now.toISOString(),
        decidedBy: input.decidedBy,
        carrierRequestId: result.status === "placed" ? result.requestId : null,
      };
      await deps.store.save(decided);
      await deps.audit({
        action: "call.approved",
        resourceId: record.assistantId,
        metadata: { businessId: record.businessId, requestId: record.id, outcome: result.status },
      });
      return { record: decided, result };
    },

    async reject(input: { businessId: string; id: string; decidedBy: string }): Promise<CallRequestRecord> {
      const record = await load(input.businessId, input.id);
      if (record.status !== "pending") throw new ApprovalError("This request has already been dealt with.", 409);
      const decided: CallRequestRecord = {
        ...record,
        status: "rejected",
        decidedAt: clock().toISOString(),
        decidedBy: input.decidedBy,
      };
      await deps.store.save(decided);
      await deps.audit({
        action: "call.rejected",
        resourceId: record.assistantId,
        metadata: { businessId: record.businessId, requestId: record.id },
      });
      return decided;
    },
  };
}

export type CallApprovals = ReturnType<typeof createCallApprovals>;
