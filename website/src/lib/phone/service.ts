import type { CapSet, SpendRequest } from "../business-accounts/caps";
import type { SpendOutcome } from "../business-accounts/usage";
import { disclosureScript, evaluateOutboundCall, type CallPurpose } from "./compliance";
import { callSpendRequest } from "./cost";
import { PhoneProviderError, countryFromE164, isE164, type PhoneProvider } from "./provider";

export interface PhoneSpendGuard {
  tryRecord(input: {
    businessId: string;
    assistantId: string | null;
    request: SpendRequest;
    ceilingUsd: number;
    businessCaps: CapSet | undefined;
    assistantCaps?: CapSet | null;
  }): Promise<SpendOutcome>;
}

export interface OutboundCallInput {
  business: { id: string; name: string; platformCeilingUsdMonthly: number; caps?: CapSet };
  assistant: { id: string; name: string | null; caps?: CapSet | null };
  /** The business's own number the call comes from, in E.164. */
  from: string;
  to: string;
  purpose: CallPurpose;
  /** Countries phone calling is switched on for in this business. */
  enabledCountries: readonly string[];
  /** The recipient's local hour at the moment of the call (0-23). */
  recipientLocalHour: number;
  onDoNotCallRegister: boolean | null;
  hasConsent: boolean;
  optedOut?: boolean;
  confidence: number;
  ownerApproved?: boolean;
  recording: boolean;
  expectedMinutes: number;
  /** Where the carrier fetches the call's instructions. */
  answerUrl: string;
}

export type OutboundCallResult =
  | { status: "placed"; requestId: string; disclosure: string }
  | { status: "refused"; reasons: string[] }
  | { status: "needs-approval"; reasons: string[] }
  | { status: "capped"; blockedBy: string }
  | { status: "failed"; message: string; retryable: boolean };

type Audit = (event: { action: string; resourceId: string; metadata?: Record<string, unknown> }) => Promise<void>;

function negate(request: SpendRequest): SpendRequest {
  return {
    usd: -request.usd,
    resources: Object.fromEntries(Object.entries(request.resources ?? {}).map(([key, amount]) => [key, -(amount as number)])),
  };
}

/**
 * Places an outbound AI call, in this order, each step able to stop it:
 *  1. the compliance gate (country, hours, consent, do-not-call, confidence),
 *  2. the spending caps (charged up front, so racing calls cannot overspend),
 *  3. the carrier. If the carrier then fails, the charge is refunded.
 * The result always says what happened and why; nothing here throws.
 */
export function createPhoneService(deps: { provider: PhoneProvider; spend: PhoneSpendGuard; audit: Audit }) {
  return {
    async placeOutboundCall(input: OutboundCallInput): Promise<OutboundCallResult> {
      if (!isE164(input.to) || !isE164(input.from)) {
        return { status: "refused", reasons: ["Both numbers must be in international format, such as +14155551234."] };
      }
      const country = countryFromE164(input.to);
      if (!country) return { status: "refused", reasons: ["Calling this country is not supported yet."] };

      const decision = evaluateOutboundCall({
        country,
        purpose: input.purpose,
        recipientLocalHour: input.recipientLocalHour,
        onDoNotCallRegister: input.onDoNotCallRegister,
        hasConsent: input.hasConsent,
        optedOut: input.optedOut,
        enabledCountries: input.enabledCountries,
        confidence: input.confidence,
        ownerApproved: input.ownerApproved,
        recording: input.recording,
      });
      if (!decision.allowed) {
        await deps.audit({
          action: decision.needsApproval ? "call.needs_approval" : "call.refused",
          resourceId: input.assistant.id,
          metadata: { businessId: input.business.id, country, purpose: input.purpose, reasons: decision.reasons },
        });
        return decision.needsApproval
          ? { status: "needs-approval", reasons: decision.reasons }
          : { status: "refused", reasons: decision.reasons };
      }

      const request = callSpendRequest(country, input.expectedMinutes);
      const charge = await deps.spend.tryRecord({
        businessId: input.business.id,
        assistantId: input.assistant.id,
        request,
        ceilingUsd: input.business.platformCeilingUsdMonthly,
        businessCaps: input.business.caps,
        assistantCaps: input.assistant.caps ?? null,
      });
      if (!charge.allowed) {
        await deps.audit({
          action: "call.capped",
          resourceId: input.assistant.id,
          metadata: { businessId: input.business.id, blockedBy: charge.blockedBy },
        });
        return { status: "capped", blockedBy: charge.blockedBy };
      }

      try {
        const placed = await deps.provider.placeCall({ from: input.from, to: input.to, answerUrl: input.answerUrl });
        await deps.audit({
          action: "call.placed",
          resourceId: input.assistant.id,
          metadata: { businessId: input.business.id, country, purpose: input.purpose, requestId: placed.requestId },
        });
        return {
          status: "placed",
          requestId: placed.requestId,
          disclosure: disclosureScript({
            assistantName: input.assistant.name,
            businessName: input.business.name,
            recording: decision.recordingNotice,
          }),
        };
      } catch (error) {
        // The call never went out, so give the charge back.
        await deps.spend
          .tryRecord({
            businessId: input.business.id,
            assistantId: input.assistant.id,
            request: negate(request),
            ceilingUsd: input.business.platformCeilingUsdMonthly,
            businessCaps: input.business.caps,
            assistantCaps: input.assistant.caps ?? null,
          })
          .catch(() => undefined);
        const message = error instanceof Error ? error.message : "The call could not be placed.";
        const retryable = error instanceof PhoneProviderError ? !error.permanent : true;
        await deps.audit({
          action: "call.failed",
          resourceId: input.assistant.id,
          metadata: { businessId: input.business.id, message, retryable },
        });
        return { status: "failed", message, retryable };
      }
    },
  };
}
