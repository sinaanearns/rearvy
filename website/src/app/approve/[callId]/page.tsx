"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { CheckCircle2, Loader2, ShieldCheck, XCircle } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/utils/constants";

type Reason = "new_app" | "changes_data" | "charges";

interface CallDetails {
  id: string;
  status: "awaiting_approval" | "running" | "succeeded" | "failed" | "declined";
  app: string;
  service: { name: string; url: string; logo_url: string; reviewed: boolean } | null;
  tool: { name: string; description: string; risk: string } | null;
  arguments: Record<string, unknown>;
  reasons: Reason[];
  price: { estimate: string | null; max: string | null } | null;
  payment:
    | { method: "rearvy_credits"; purchased_available_usd: number; top_up_contact: string }
    | { method: "service" }
    | null;
  expires_at: string;
  failure: { code: string; message: string } | null;
}

const REASON_TEXT: Record<Reason, (app: string, service: string) => string> = {
  new_app: (app, service) => `${app} has not used ${service} for you before.`,
  changes_data: () => "This tool changes data, so Rearvy asks every time.",
  charges: () => "This costs money, so Rearvy asks every time, at the price below.",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Where a person approves a tool call another app asked Rearvy to make for
 * them. This page, under the person's own Rearvy session, is the only place
 * such a call can be approved; the asking app can only link here.
 */
export default function ApproveServiceCallPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const { callId } = useParams<{ callId: string }>();
  const [details, setDetails] = useState<CallDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<"approve" | "decline" | null>(null);

  const authorised = useCallback(
    async (init: RequestInit = {}) => {
      if (!user) throw new Error("Sign in to continue.");
      const token = await user.getIdToken();
      return fetch(`/api/services/calls/${encodeURIComponent(callId)}`, {
        ...init,
        cache: "no-store",
        headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), Authorization: `Bearer ${token}` },
      });
    },
    [callId, user]
  );

  const load = useCallback(async () => {
    const response = await authorised();
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok || !isRecord(payload)) {
      setError(isRecord(payload) && typeof payload.error === "string" ? payload.error : "This request was not found.");
      return;
    }
    setDetails(payload as unknown as CallDetails);
  }, [authorised]);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace(`/login?redirect=${encodeURIComponent(`/approve/${callId}`)}`);
      return;
    }
    void load().catch(() => setError("Unable to load this request."));
  }, [callId, load, loading, router, user]);

  const decide = async (action: "approve" | "decline") => {
    setSubmitting(action);
    setError(null);
    try {
      const response = await authorised({ method: "POST", body: JSON.stringify({ action }) });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setError(isRecord(payload) && typeof payload.error === "string" ? payload.error : "Unable to complete this.");
      }
      await load();
    } catch {
      setError("Unable to complete this.");
    } finally {
      setSubmitting(null);
    }
  };

  const serviceName = details?.service?.name ?? "this service";
  const waiting = details?.status === "awaiting_approval";

  return (
    <main className="grid min-h-screen place-items-center bg-[#030405] px-5 py-10 text-white">
      <section className="w-full max-w-lg rounded-2xl border border-white/10 bg-white/[0.04] p-6 shadow-2xl shadow-black/40">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-white/60">
          <ShieldCheck className="h-4 w-4" aria-hidden />
          Rearvy approval
        </p>

        {!details && !error && (
          <p className="mt-6 flex items-center gap-2 text-sm text-white/70">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading the request…
          </p>
        )}

        {details && (
          <>
            <h1 className="mt-4 text-xl font-bold leading-snug">
              {details.app} wants to use {details.tool?.name ?? "a tool"} from {serviceName}
            </h1>
            {details.tool?.description && <p className="mt-2 text-sm text-white/70">{details.tool.description}</p>}
            {details.service && !details.service.reviewed && (
              <p className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                Rearvy has not reviewed {details.service.name} yet. You can use it because you signed in to it with
                Rearvy.
              </p>
            )}

            {waiting && (
              <ul className="mt-4 space-y-1 text-sm text-white/80">
                {details.reasons.map((reason) => (
                  <li key={reason}>• {REASON_TEXT[reason](details.app, serviceName)}</li>
                ))}
              </ul>
            )}

            {details.price && (
              <div className="mt-4 rounded-lg border border-white/10 bg-white/[0.03] p-3 text-sm">
                <p className="font-semibold">Price</p>
                <p className="mt-1 text-white/75">
                  {details.price.estimate ?? "Unknown"}
                  {details.price.max && details.price.max !== details.price.estimate
                    ? `, at most ${details.price.max}`
                    : ""}
                </p>
                <p className="mt-1 text-xs text-white/55">You are charged only what it costs, never more than this.</p>
                {details.payment?.method === "rearvy_credits" ? (
                  <p className="mt-2 text-xs text-white/70">
                    Paid from your purchased Rearvy credits (you have{" "}
                    {details.payment.purchased_available_usd.toLocaleString("en-US", { style: "currency", currency: "USD" })}
                    ). Free daily credits cannot pay for other businesses&apos; tools.{" "}
                    <a className="underline" href={CONTACT_MAILTO}>
                      Contact {CONTACT_EMAIL} for more credit
                    </a>
                  </p>
                ) : details.payment?.method === "service" ? (
                  <p className="mt-2 text-xs text-white/70">Charged by {serviceName} on your plan with them.</p>
                ) : null}
              </div>
            )}

            <details className="mt-4 text-xs text-white/65">
              <summary className="cursor-pointer">What it will send</summary>
              <pre className="mt-2 max-h-56 overflow-auto rounded-lg border border-white/10 bg-black/40 p-3">
                {JSON.stringify(details.arguments, null, 2)}
              </pre>
            </details>

            {waiting ? (
              <div className="mt-6 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={submitting !== null}
                  onClick={() => void decide("approve")}
                  className="inline-flex h-10 items-center rounded-lg bg-white px-4 text-sm font-semibold text-black disabled:opacity-60"
                >
                  {submitting === "approve" && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
                  {details.price ? "Approve and pay" : "Approve"}
                </button>
                <button
                  type="button"
                  disabled={submitting !== null}
                  onClick={() => void decide("decline")}
                  className="inline-flex h-10 items-center rounded-lg border border-white/15 px-4 text-sm font-semibold text-white disabled:opacity-60"
                >
                  Decline
                </button>
              </div>
            ) : (
              <p className="mt-6 flex items-center gap-2 text-sm">
                {details.status === "succeeded" || details.status === "running" ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-300" aria-hidden />
                ) : (
                  <XCircle className="h-4 w-4 text-rose-300" aria-hidden />
                )}
                {details.status === "succeeded"
                  ? `Done. You can return to ${details.app}.`
                  : details.status === "running"
                    ? `Approved. ${serviceName} is working on it; ${details.app} will get the result.`
                    : details.status === "declined"
                      ? `Declined. ${details.app} was told.`
                      : (details.failure?.message ?? "This did not run.")}
              </p>
            )}
            {waiting && (
              <p className="mt-4 text-xs text-white/50">
                Approving also lets {details.app} use this tool of {serviceName} for you again without asking, unless it
                changes data or costs money. You can remove that in Settings › Connected apps.
              </p>
            )}
          </>
        )}

        {error && <p className="mt-4 text-sm text-rose-300">{error}</p>}
      </section>
    </main>
  );
}
