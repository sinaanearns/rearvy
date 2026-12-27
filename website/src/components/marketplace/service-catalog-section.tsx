"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Check, ExternalLink, Link2, Loader2, Plug, ShieldCheck, Star, Unplug } from "lucide-react";
import { toast } from "sonner";

import { useAuth } from "@/components/auth-provider";
import { ServiceLogo } from "@/components/services/service-logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { readResponseJsonRecord } from "@/lib/api/request-body";
import type { PublicServiceEntry } from "@/lib/business-listings/service-catalog-view";
import { SERVICE_ACCESS_LABELS } from "@/lib/business-listings/setup-package";
import { cn } from "@/lib/utils";

type Enablement = {
  listing_id: string;
  status: "enabled" | "disabled";
  granted_tool_ids: string[];
  preferred: boolean;
  account_link: { status: "not_linked" | "linked"; account_label: string | null };
};

const RISK_TONE: Record<PublicServiceEntry["tools"][number]["risk"], string> = {
  read: "text-muted-foreground",
  write: "text-amber-600 dark:text-amber-300",
  publish: "text-amber-600 dark:text-amber-300",
  destructive: "text-rose-600 dark:text-rose-300",
};

function readErrorMessage(payload: Record<string, unknown>, fallback: string) {
  return typeof payload.error === "string" ? payload.error : fallback;
}

function accessTone(access: string) {
  if (access === "free" || access === "included") return "border-emerald-500/30 text-emerald-700 dark:text-emerald-300";
  if (access === "paid" || access === "credits" || access === "rearvy_credits") return "border-sky-500/30 text-sky-700 dark:text-sky-300";
  return "border-border/70 text-muted-foreground";
}

/**
 * Services businesses registered with the setup prompt and Rearvy published.
 * Enabling one lets Rearvy call its tools for this user under an opaque
 * reference; each service handles its own plans, payments, and credits.
 */
export function ServiceCatalogSection() {
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const highlightId = searchParams.get("service");
  const linkReturned = searchParams.get("link") === "returned";

  const [services, setServices] = useState<PublicServiceEntry[]>([]);
  const [enablements, setEnablements] = useState<Enablement[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const verifiedReturn = useRef(false);

  const authorizedFetch = useCallback(
    async (input: string, init?: RequestInit) => {
      if (!user) throw new Error("Sign in to manage your services.");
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
    try {
      const [catalogResponse, enabledResponse] = await Promise.all([
        fetch("/api/services/catalog", { cache: "no-store" }),
        user ? authorizedFetch("/api/services/enablements") : null,
      ]);
      const catalogPayload = await readResponseJsonRecord(catalogResponse);
      if (catalogResponse.ok && Array.isArray(catalogPayload.services)) {
        setServices(catalogPayload.services as PublicServiceEntry[]);
      }
      if (enabledResponse) {
        const enabledPayload = await readResponseJsonRecord(enabledResponse);
        if (enabledResponse.ok && Array.isArray(enabledPayload.enablements)) {
          setEnablements(enabledPayload.enablements as Enablement[]);
        }
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load services.");
    } finally {
      setLoading(false);
    }
  }, [authorizedFetch, user]);

  useEffect(() => {
    void load();
  }, [load]);

  const enablementFor = useCallback(
    (serviceId: string) =>
      enablements.find((entry) => entry.listing_id === serviceId && entry.status === "enabled") ?? null,
    [enablements]
  );

  const mutate = async (serviceId: string, action: () => Promise<Response>, success: string) => {
    setBusyId(serviceId);
    try {
      const response = await action();
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) throw new Error(readErrorMessage(payload, "That did not work."));
      toast.success(success);
      await load();
      return payload;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That did not work.");
      return null;
    } finally {
      setBusyId(null);
    }
  };

  const enable = (service: PublicServiceEntry) =>
    mutate(
      service.id,
      () => authorizedFetch("/api/services/enablements", { method: "POST", body: JSON.stringify({ listing_id: service.id }) }),
      `${service.name} is enabled. Rearvy can use its tools in chat.`
    );

  const disable = (service: PublicServiceEntry) =>
    mutate(
      service.id,
      () => authorizedFetch(`/api/services/enablements?listing_id=${encodeURIComponent(service.id)}`, { method: "DELETE" }),
      `${service.name} is disabled.`
    );

  const togglePreferred = (service: PublicServiceEntry, preferred: boolean) =>
    mutate(
      service.id,
      () => authorizedFetch("/api/services/enablements", { method: "PATCH", body: JSON.stringify({ listing_id: service.id, preferred }) }),
      preferred ? `Rearvy will prefer ${service.name} when several services can do a task.` : `${service.name} is no longer preferred.`
    );

  const startLink = async (service: PublicServiceEntry) => {
    setBusyId(service.id);
    try {
      const response = await authorizedFetch(`/api/services/enablements/${encodeURIComponent(service.id)}/link`, {
        method: "POST",
        body: JSON.stringify({ action: "start" }),
      });
      const payload = await readResponseJsonRecord(response);
      if (!response.ok || typeof payload.link_url !== "string") {
        throw new Error(readErrorMessage(payload, "Could not start linking."));
      }
      // Hands off to the service's own sign-in page.
      window.location.assign(payload.link_url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not start linking.");
      setBusyId(null);
    }
  };

  // Back from the service's sign-in page: ask the service, server to server,
  // whether the link exists. The redirect itself proves nothing.
  useEffect(() => {
    if (!user || !highlightId || !linkReturned || verifiedReturn.current) return;
    verifiedReturn.current = true;
    void (async () => {
      const payload = await mutate(
        highlightId,
        () =>
          authorizedFetch(`/api/services/enablements/${encodeURIComponent(highlightId)}/link`, {
            method: "POST",
            body: JSON.stringify({ action: "verify" }),
          }),
        "Checked your account link."
      );
      if (payload && payload.linked === false) {
        toast.message("The service has not confirmed a linked account yet.");
      }
      router.replace(`${pathname}?service=${encodeURIComponent(highlightId)}`);
    })();
    // mutate is recreated each render; running once per return is intended.
  }, [user, highlightId, linkReturned]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading services…
      </div>
    );
  }

  if (services.length === 0) return null;

  return (
    <section className="space-y-3" aria-labelledby="services-heading">
      <div>
        <h3 id="services-heading" className="flex items-center gap-2 text-base font-semibold">
          <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
          Services
        </h3>
        <p className="text-sm text-muted-foreground">
          Enable a service to let Rearvy use its tools in chat. Rearvy picks a free option first and
          asks before anything that charges. Each service manages its own plans and credits.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {services.map((service) => {
          const enablement = enablementFor(service.id);
          const writeTools = service.tools.filter((tool) => tool.risk !== "read");
          const isBusy = busyId === service.id;

          return (
            <div
              key={service.id}
              id={`service-${service.id}`}
              className={cn(
                "flex flex-col gap-3 rounded-lg border border-border/70 p-4",
                highlightId === service.id && "border-primary/60 ring-1 ring-primary/35"
              )}
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <ServiceLogo src={service.logo_url} name={service.name} size={20} />
                  <span className="font-medium">{service.name}</span>
                  <Badge variant="secondary" className="gap-1 text-[11px]">
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                    Rearvy approved
                  </Badge>
                  {enablement ? (
                    <span className="flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-300">
                      <Check className="h-3 w-3" /> Enabled
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{service.category}</p>
                <p className="mt-2 text-sm text-muted-foreground">{service.description}</p>
              </div>

              <ul className="space-y-2 text-xs">
                {service.tools.slice(0, 5).map((tool) => (
                  <li key={tool.id}>
                    <div className="flex items-start gap-1.5">
                      <span className={cn("font-medium", RISK_TONE[tool.risk])}>{tool.risk}</span>
                      <span className="text-muted-foreground">{tool.name}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {service.plans.map((plan) => {
                        const row = service.pricing.find(
                          (entry) => entry.tool_id === tool.id && entry.plan_id === plan.id
                        );
                        if (!row) return null;
                        const detail = [row.cost_label, row.allowance_label, ...row.restrictions]
                          .filter(Boolean)
                          .join(" · ");
                        return (
                          <span
                            key={plan.id}
                            className={cn("rounded-full border px-2 py-px text-[11px]", accessTone(row.access))}
                          >
                            {plan.name}: {SERVICE_ACCESS_LABELS[row.access]}
                            {detail ? ` · ${detail}` : ""}
                          </span>
                        );
                      })}
                    </div>
                  </li>
                ))}
                {service.tools.length > 5 ? (
                  <li className="text-muted-foreground">+{service.tools.length - 5} more</li>
                ) : null}
              </ul>

              <div className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                {service.plans.map((plan) => (
                  <span key={plan.id} className="inline-flex items-center gap-1 rounded-md border border-border/70 px-2 py-0.5">
                    <span className="font-medium text-foreground/85">{plan.name}</span>
                    {plan.price_label}
                    {plan.upgrade_url ? (
                      <a
                        href={plan.upgrade_url}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        className="inline-flex items-center hover:text-foreground"
                      >
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        <span className="sr-only">{plan.name} plan page</span>
                      </a>
                    ) : null}
                  </span>
                ))}
              </div>

              {writeTools.length > 0 ? (
                <p className="rounded-md border border-amber-500/40 bg-amber-500/5 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
                  {writeTools.length} {writeTools.length === 1 ? "tool" : "tools"} can change data on{" "}
                  {service.name}. Each one asks for your approval in chat before it runs.
                </p>
              ) : null}

              {enablement?.account_link.status === "linked" ? (
                <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                  Linked to your {service.name} account
                  {enablement.account_link.account_label ? ` (${enablement.account_link.account_label})` : ""}.
                </p>
              ) : null}

              <div className="mt-auto flex flex-wrap items-center gap-2">
                {enablement ? (
                  <>
                    <Button size="sm" variant="outline" disabled={isBusy} onClick={() => void disable(service)}>
                      <Unplug className="mr-1.5 h-3.5 w-3.5" />
                      Disable
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      aria-pressed={enablement.preferred}
                      onClick={() => void togglePreferred(service, !enablement.preferred)}
                    >
                      <Star className={cn("mr-1.5 h-3.5 w-3.5", enablement.preferred && "fill-current")} />
                      {enablement.preferred ? "Preferred" : "Prefer"}
                    </Button>
                    {enablement.account_link.status !== "linked" ? (
                      <Button size="sm" variant="outline" disabled={isBusy} onClick={() => void startLink(service)}>
                        <Link2 className="mr-1.5 h-3.5 w-3.5" />
                        Link existing account
                      </Button>
                    ) : null}
                  </>
                ) : (
                  <Button size="sm" disabled={isBusy || !user} onClick={() => void enable(service)}>
                    {isBusy ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plug className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Enable
                  </Button>
                )}
                <a
                  href={service.url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="flex items-center gap-1 text-xs text-muted-foreground hover:underline"
                >
                  Website <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
