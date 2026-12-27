"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Check,
  ExternalLink,
  Loader2,
  Plug,
  Search,
  ShieldCheck,
  Unplug,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { readResponseJsonRecord } from "@/lib/api/request-body";

type CatalogCapability = {
  id: string;
  name: string;
  description: string;
  risk: "read" | "write" | "publish" | "destructive";
  approvalRequired: boolean;
  businessCapabilities?: string[];
};

type CatalogCommerce = {
  upgradeOffers?: Array<{
    id: string;
    planName: string;
    price: { amountCents: number; currency: string; billingPeriod: "month" | "year" | "one_time" };
    benefitSummary: string;
    upgradeUrl: string;
  }>;
  usageLimits?: Array<{
    capabilityId: string;
    freePlanName: string;
    freeLimitSummary: string;
    upgradeOfferId: string;
  }>;
};

type CatalogConnector = {
  id: string;
  connector_id: string;
  connector_version: string;
  manifest: {
    displayName: string;
    description: string;
    publisher: string;
    capabilities: CatalogCapability[];
    commerce?: CatalogCommerce;
    runtime?: { branding?: { homepageUrl?: string } };
  };
};

type Installation = {
  id: string;
  connector_definition_id: string;
  status: string;
  granted_capability_ids: string[];
  external_account_label: string | null;
};

const RISK_TONE: Record<CatalogCapability["risk"], string> = {
  read: "text-muted-foreground",
  write: "text-amber-600 dark:text-amber-300",
  publish: "text-amber-600 dark:text-amber-300",
  destructive: "text-rose-600 dark:text-rose-300",
};

function readErrorMessage(payload: Record<string, unknown>, fallback: string) {
  return typeof payload.error === "string" ? payload.error : fallback;
}

function formatPlanPrice(offer: NonNullable<CatalogCommerce["upgradeOffers"]>[number]) {
  let amount: string;
  try {
    amount = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: offer.price.currency,
      maximumFractionDigits: 2,
    }).format(offer.price.amountCents / 100);
  } catch {
    amount = `${offer.price.amountCents / 100} ${offer.price.currency}`;
  }

  return offer.price.billingPeriod === "one_time"
    ? amount
    : `${amount}/${offer.price.billingPeriod}`;
}

type ConnectorCatalogSectionProps = {
  presentation?: "marketplace" | "apps";
  highlightConnectorId?: string | null;
};

/**
 * The published third-party connectors a user can install, and the ones they
 * already have.
 *
 * Installing sends the browser to the publisher's own OAuth screen; the consent
 * summary here is what the user sees before that happens, so it lists every
 * capability and flags the ones that will change data on the far side.
 */
export function ConnectorCatalogSection({
  presentation = "marketplace",
  highlightConnectorId = null,
}: ConnectorCatalogSectionProps) {
  const { user } = useAuth();
  const [catalog, setCatalog] = useState<CatalogConnector[]>([]);
  const [installations, setInstallations] = useState<Installation[]>([]);
  const [loading, setLoading] = useState(true);
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const isAppsCatalog = presentation === "apps";

  const authorizedFetch = useCallback(
    async (input: string, init?: RequestInit) => {
      if (!user) throw new Error("Not signed in");
      const token = await user.getIdToken();
      return fetch(input, {
        ...init,
        headers: {
          ...(init?.headers ?? {}),
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });
    },
    [user]
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [catalogResponse, installedResponse] = await Promise.all([
        fetch("/api/connectors/catalog"),
        user ? authorizedFetch("/api/connectors/installations") : null,
      ]);

      const catalogPayload = await readResponseJsonRecord(catalogResponse);
      if (catalogResponse.ok && Array.isArray(catalogPayload.connectors)) {
        setCatalog(catalogPayload.connectors as CatalogConnector[]);
      }

      if (installedResponse) {
        const installedPayload = await readResponseJsonRecord(installedResponse);
        if (installedResponse.ok && Array.isArray(installedPayload.installations)) {
          setInstallations(installedPayload.installations as Installation[]);
        }
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load connectors");
    } finally {
      setLoading(false);
    }
  }, [authorizedFetch, user]);

  useEffect(() => {
    void load();
  }, [load]);

  const connect = async (connector: CatalogConnector) => {
    setConnectingId(connector.id);
    try {
      const response = await authorizedFetch(`/api/connectors/${connector.id}/connect`, {
        method: "POST",
        body: JSON.stringify({
          granted_capability_ids: connector.manifest.capabilities.map((c) => c.id),
        }),
      });

      const payload = await readResponseJsonRecord(response);
      if (!response.ok || typeof payload.authorize_url !== "string") {
        throw new Error(readErrorMessage(payload, "Could not start authorisation"));
      }

      // Hands off to the publisher's own consent screen.
      window.location.assign(payload.authorize_url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not start authorisation");
      setConnectingId(null);
    }
  };

  const disconnect = async (installationId: string) => {
    try {
      const response = await authorizedFetch(
        `/api/connectors/installations?installation_id=${encodeURIComponent(installationId)}`,
        { method: "DELETE" }
      );
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) {
        throw new Error(readErrorMessage(payload, "Could not disconnect"));
      }

      toast.success("Connector disconnected.");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not disconnect");
    }
  };

  const visibleCatalog = useMemo(() => {
    if (!isAppsCatalog || !searchQuery.trim()) return catalog;

    const query = searchQuery.trim().toLowerCase();
    return catalog.filter((connector) => {
      const capabilities = connector.manifest.capabilities.flatMap((capability) => [
        capability.name,
        ...(capability.businessCapabilities ?? []),
      ]);
      return [
        connector.manifest.displayName,
        connector.manifest.description,
        connector.manifest.publisher,
        ...capabilities,
      ].some((value) => value.toLowerCase().includes(query));
    });
  }, [catalog, isAppsCatalog, searchQuery]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading connectors…
      </div>
    );
  }

  if (catalog.length === 0) {
    if (!isAppsCatalog) return null;

    return (
      <section
        aria-labelledby="approved-apps-heading"
        className="rounded-xl border border-dashed border-border/70 bg-card/30 p-5"
      >
        <h2 id="approved-apps-heading" className="flex items-center gap-2 text-base font-semibold">
          <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
          No approved apps yet
        </h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Apps appear here only after Rearvy has reviewed and published their connection.
        </p>
      </section>
    );
  }

  return (
    <section className="space-y-3">
      <div>
        <h3 className="flex items-center gap-2 text-base font-semibold">
          {isAppsCatalog ? (
            <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
          ) : (
            <Plug className="h-4 w-4" aria-hidden="true" />
          )}
          {isAppsCatalog ? "Approved apps" : "Platform connectors"}
        </h3>
        <p className="text-sm text-muted-foreground">
          {isAppsCatalog
            ? "Only apps approved by Rearvy can be connected and used in chat."
            : "Third-party platforms whose capabilities become tools in Rearvy chat. Every result is labelled with the platform it came from."}
        </p>
      </div>

      {isAppsCatalog ? (
        <div className="relative max-w-xl">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            aria-label="Search approved apps"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Search apps, websites, or capabilities"
            className="h-10 pl-9"
          />
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        {visibleCatalog.map((connector) => {
          const installation = installations.find(
            (entry) =>
              entry.connector_definition_id === connector.id && entry.status === "active"
          );
          const writeCapabilities = connector.manifest.capabilities.filter(
            (capability) => capability.risk !== "read"
          );
          const usageLimit = connector.manifest.commerce?.usageLimits?.[0];
          const upgradeOffer = usageLimit
            ? connector.manifest.commerce?.upgradeOffers?.find(
                (offer) => offer.id === usageLimit.upgradeOfferId
              )
            : undefined;

          return (
            <div
              key={connector.id}
              id={`app-${connector.id}`}
              className={cn(
                "flex flex-col gap-3 rounded-lg border border-border/70 p-4",
                highlightConnectorId === connector.id && "border-primary/60 ring-1 ring-primary/35"
              )}
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-medium">{connector.manifest.displayName}</span>
                  {isAppsCatalog ? (
                    <Badge variant="secondary" className="gap-1 text-[11px]">
                      <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                      Rearvy approved
                    </Badge>
                  ) : null}
                  <Badge variant="secondary" className="text-[11px]">
                    v{connector.connector_version}
                  </Badge>
                  {installation ? (
                    <span className="flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-300">
                      <Check className="h-3 w-3" /> Connected
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  by {connector.manifest.publisher}
                </p>
                <p className="mt-2 text-sm text-muted-foreground">
                  {connector.manifest.description}
                </p>
              </div>

              <ul className="space-y-1 text-xs">
                {connector.manifest.capabilities.slice(0, 5).map((capability) => (
                  <li key={capability.id} className="flex items-start gap-1.5">
                    <span className={cn("font-medium", RISK_TONE[capability.risk])}>
                      {capability.risk}
                    </span>
                    <span className="text-muted-foreground">{capability.name}</span>
                  </li>
                ))}
                {connector.manifest.capabilities.length > 5 ? (
                  <li className="text-muted-foreground">
                    +{connector.manifest.capabilities.length - 5} more
                  </li>
                ) : null}
              </ul>

              {writeCapabilities.length > 0 ? (
                <p className="rounded-md border border-amber-500/40 bg-amber-500/5 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
                  {writeCapabilities.length}{" "}
                  {writeCapabilities.length === 1 ? "capability" : "capabilities"} can change data on{" "}
                  {connector.manifest.displayName}. Each one asks for your approval in chat before
                  it runs.
                </p>
              ) : null}

              {isAppsCatalog && usageLimit && upgradeOffer ? (
                <p className="rounded-md border border-sky-400/25 bg-sky-400/5 px-2.5 py-1.5 text-[11px] leading-5 text-sky-800 dark:text-sky-200">
                  {usageLimit.freePlanName}: {usageLimit.freeLimitSummary} Upgrade to{" "}
                  {upgradeOffer.planName} for {formatPlanPrice(upgradeOffer)} to{" "}
                  {upgradeOffer.benefitSummary}
                </p>
              ) : null}

              <div className="mt-auto flex items-center gap-2">
                {installation ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => disconnect(installation.id)}
                  >
                    <Unplug className="mr-1.5 h-3.5 w-3.5" />
                    Disconnect
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    disabled={connectingId === connector.id || !user}
                    onClick={() => connect(connector)}
                  >
                    {connectingId === connector.id ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plug className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Connect
                  </Button>
                )}

                {connector.manifest.runtime?.branding?.homepageUrl ? (
                  <a
                    href={connector.manifest.runtime.branding.homepageUrl}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="flex items-center gap-1 text-xs text-muted-foreground hover:underline"
                  >
                    Website <ExternalLink className="h-3 w-3" />
                  </a>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      {isAppsCatalog && visibleCatalog.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border/70 p-5 text-sm text-muted-foreground">
          No approved apps match that search.
        </p>
      ) : null}
    </section>
  );
}
