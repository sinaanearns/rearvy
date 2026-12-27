"use client";

import { AlertTriangle, ExternalLink, Plug } from "lucide-react";

import { DataCardFrame } from "./data-card-frame";
import {
  stripConnectorAttribution,
  type ConnectorAttribution,
} from "@/lib/chat/connector-attribution";
import {
  formatConnectorUpgradePrice,
  readConnectorEntitlement,
  stripConnectorEntitlement,
} from "@/lib/chat/connector-entitlement";
import { readServiceDisplay, stripServiceDisplay } from "@/lib/chat/service-tool-display";

const RISK_LABELS: Record<ConnectorAttribution["risk"], string> = {
  read: "Read",
  write: "Write",
  publish: "Publish",
  destructive: "Destructive",
};

/**
 * Non-read capabilities are the ones a user should notice after the fact, so
 * they carry a warmer tone than a routine lookup.
 */
function toneForRisk(risk: ConnectorAttribution["risk"]) {
  if (risk === "destructive") return "rose" as const;
  if (risk === "publish" || risk === "write") return "amber" as const;
  return "violet" as const;
}

function formatLabel(value: string) {
  return value.replace(/([A-Z])/g, " $1").replace(/[_-]+/g, " ").trim();
}

function isConnectorError(payload: Record<string, unknown>) {
  return payload.isError === true;
}

function readErrorText(payload: Record<string, unknown>) {
  const content = payload.content;
  if (!Array.isArray(content)) return null;

  const first = content.find(
    (entry): entry is { text: string } =>
      Boolean(entry) &&
      typeof entry === "object" &&
      typeof (entry as { text?: unknown }).text === "string"
  );
  return first?.text ?? null;
}

/**
 * Renders one third-party connector result, credited to the platform that
 * produced it.
 *
 * Everything here except the attribution block is written by the connector, so
 * values are rendered as plain text only — never as markup, and never as a link
 * the page follows on its own.
 */
export function ConnectorToolCard({
  attribution,
  output,
}: {
  attribution: ConnectorAttribution;
  output: Record<string, unknown>;
}) {
  const attributedPayload = stripConnectorAttribution(output);
  const entitlement = readConnectorEntitlement(attributedPayload);
  const serviceDisplay = readServiceDisplay(attributedPayload);
  const payload = stripServiceDisplay(stripConnectorEntitlement(attributedPayload));
  const failed = isConnectorError(payload);
  // A service failure is explained in Rearvy's own words; the text meant for
  // the model (alternatives, reset times) is already shown above the card.
  const lastServiceEntry = serviceDisplay?.entries[serviceDisplay.entries.length - 1] ?? null;
  const errorText = failed ? (lastServiceEntry?.reason ?? readErrorText(payload)) : null;

  const capability = attribution.capability_name || attribution.capability_id;
  const subtitle = [capability, attribution.publisher ? `by ${attribution.publisher}` : null]
    .filter(Boolean)
    .join(" · ");

  const entries = Object.entries(payload).filter(
    ([, value]) => value === null || typeof value !== "object"
  );

  return (
    <DataCardFrame
      icon={failed ? AlertTriangle : Plug}
      title={attribution.display_name}
      subtitle={subtitle}
      tone={failed ? "rose" : toneForRisk(attribution.risk)}
      accessory={
        <span className="rounded-full border border-border/70 px-2 py-0.5 text-[11px] font-medium text-muted-foreground dark:border-white/10">
          {RISK_LABELS[attribution.risk]}
        </span>
      }
    >
      <div className="space-y-2 text-sm">
        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
          External platform · not a Rearvy feature
        </p>

        {failed ? (
          <div className="rounded-[8px] border border-border/70 bg-muted/30 p-3 leading-6 text-foreground/90 dark:border-white/10 dark:bg-white/[0.04]">
            {errorText || `${attribution.display_name} could not complete this action.`}
          </div>
        ) : entries.length > 0 ? (
          <dl className="space-y-2">
            {entries.map(([key, value]) => (
              <div
                key={key}
                className="flex items-center justify-between gap-3 rounded-[8px] border border-border/70 bg-background/78 px-3 py-2 dark:border-white/10 dark:bg-white/[0.04]"
              >
                <dt className="min-w-0 truncate text-muted-foreground">{formatLabel(key)}</dt>
                <dd className="max-w-[60%] truncate text-right font-semibold text-foreground">
                  {String(value)}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <div className="rounded-[8px] border border-border/70 bg-muted/30 p-3 leading-6 text-muted-foreground dark:border-white/10 dark:bg-white/[0.04]">
            {attribution.display_name} completed {capability}.
          </div>
        )}

        {entitlement ? (
          <a
            href={entitlement.upgradeUrl}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="flex items-start gap-2 rounded-[8px] border border-sky-400/30 bg-sky-400/10 px-3 py-2.5 text-left text-xs leading-5 text-sky-800 transition-colors hover:bg-sky-400/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-sky-200"
          >
            <span className="min-w-0 flex-1">
              <span className="block font-medium">
                {entitlement.freePlanName} limit reached · {entitlement.freeLimitSummary}
              </span>
              <span className="mt-0.5 block text-sky-700/90 dark:text-sky-200/85">
                Upgrade to {entitlement.upgradePlanName} for{" "}
                {formatConnectorUpgradePrice(entitlement)} to {entitlement.benefitSummary}
              </span>
            </span>
            <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </a>
        ) : null}
      </div>
    </DataCardFrame>
  );
}
