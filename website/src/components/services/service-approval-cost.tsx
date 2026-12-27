"use client";

import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth-provider";
import { ServiceLogo } from "@/components/services/service-logo";
import { SERVICE_ACCESS_BADGES, type ServiceDisplayAccess } from "@/lib/chat/service-tool-display";

type ApprovalCost = {
  appName: string;
  logoUrl: string | null;
  toolName: string | null;
  access: ServiceDisplayAccess | null;
  quote: { estimateLabel: string; maxLabel: string; expiresAt: string } | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function readCost(payload: unknown): ApprovalCost | null {
  if (!isRecord(payload)) return null;
  const appName = readText(payload.app_name);
  if (!appName) return null;
  const logo = readText(payload.logo_url);
  const access = readText(payload.access);
  const quote = isRecord(payload.quote) ? payload.quote : null;
  const estimateLabel = quote ? readText(quote.estimate_label) : null;
  const maxLabel = quote ? readText(quote.max_label) : null;
  const expiresAt = quote ? readText(quote.expires_at) : null;
  return {
    appName,
    logoUrl: logo && logo.startsWith("https://") ? logo : null,
    toolName: readText(payload.tool_name),
    access:
      access === "free" ||
      access === "included" ||
      access === "paid" ||
      access === "credits" ||
      access === "rearvy_credits"
        ? access
        : null,
    quote: estimateLabel && maxLabel && expiresAt ? { estimateLabel, maxLabel, expiresAt } : null,
  };
}

/**
 * The verified cost behind a service tool's approval request: the exact quote
 * Rearvy recorded when it asked, which the call is held to. Renders nothing
 * for tools that are not services.
 */
export function ServiceApprovalCost({ toolCallId }: { toolCallId: string }) {
  const { user } = useAuth();
  const [cost, setCost] = useState<ApprovalCost | null>(null);

  useEffect(() => {
    if (!user || !toolCallId) return;
    let cancelled = false;
    void (async () => {
      try {
        const token = await user.getIdToken();
        const response = await fetch(
          `/api/services/invocations?tool_call_id=${encodeURIComponent(toolCallId)}`,
          { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" }
        );
        if (!response.ok) return;
        const next = readCost(await response.json());
        if (!cancelled) setCost(next);
      } catch {
        // The approval still works without the summary; the server enforces
        // the recorded quote either way.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, toolCallId]);

  if (!cost) return null;

  const expires = cost.quote ? new Date(cost.quote.expiresAt) : null;
  const holdUntil =
    expires && !Number.isNaN(expires.getTime())
      ? expires.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
      : null;
  const free = cost.access === "free" || cost.access === "included";

  return (
    <div className="mt-2 space-y-0.5 text-xs">
      <div className="flex flex-wrap items-center gap-1.5 font-medium text-muted-foreground">
        <ServiceLogo src={cost.logoUrl} name={cost.appName} size={14} />
        <span className="text-foreground/85">{cost.appName}</span>
        {cost.toolName ? (
          <>
            <span aria-hidden="true">·</span>
            <span>{cost.toolName}</span>
          </>
        ) : null}
        {cost.access ? (
          <>
            <span aria-hidden="true">·</span>
            <span>{SERVICE_ACCESS_BADGES[cost.access]}</span>
          </>
        ) : null}
      </div>
      <p className="text-[11px] leading-5 text-muted-foreground">
        {cost.quote
          ? `Costs ${cost.quote.estimateLabel}${
              cost.quote.maxLabel !== cost.quote.estimateLabel ? `, at most ${cost.quote.maxLabel}` : ""
            }, charged by ${cost.appName}${holdUntil ? `. This price is held until ${holdUntil}` : ""}. It will not be charged more.`
          : free
            ? "No charge on your current plan."
            : `${cost.appName} will not charge for this unless you approve a verified price first.`}
      </p>
    </div>
  );
}
