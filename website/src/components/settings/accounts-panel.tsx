"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowUpRight, KeyRound, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { siteDisplayName } from "@/lib/chat/sign-in-request";
import { getIdToken } from "@/lib/firebase/auth";
import { SiteLogo } from "@/components/ui/site-logo";
import { cn } from "@/lib/utils";
import type { LoginHandle } from "@/lib/work/logins/login-vault";
import { AgentChannelsCard } from "./agent-channels-card";
import { AgentReviewCard } from "./agent-review-card";
import { ServiceApiKeys } from "./service-api-keys";
import { WebApiSites } from "./web-api-sites";

// The connect cards are large (every provider's OAuth flow), so they load on demand.
const IntegrationsPanel = dynamic(
  () => import("@/components/integrations/integrations-panel").then((mod) => mod.IntegrationsPanel),
  {
    loading: () => (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading connections…
      </div>
    ),
  }
);

type AccountFilter = "all" | "connections" | "logins" | "apikeys";

const FILTERS: Array<{ id: AccountFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "connections", label: "Connections" },
  { id: "logins", label: "Logins" },
  { id: "apikeys", label: "API Keys" },
];

async function authedJson(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const token = await getIdToken();
  if (!token) throw new Error("Sign in to see your accounts.");
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, ...(init?.headers ?? {}) },
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "That did not work.");
  return payload;
}

function describeUse(login: LoginHandle) {
  if (!login.last_used_at) return "Not signed in yet";
  const date = new Date(login.last_used_at);
  return Number.isNaN(date.getTime()) ? "Signed in before" : `Last signed in ${date.toLocaleDateString()}`;
}

function Row({
  title,
  subtitle,
  detail,
  action,
}: {
  title: string;
  subtitle?: string | null;
  detail?: string;
  action?: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 py-3">
      <SiteLogo site={title} name={title} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-foreground">{title}</p>
        {subtitle ? <p className="truncate text-xs text-muted-foreground">{subtitle}</p> : null}
        {detail ? <p className="truncate text-xs text-muted-foreground">{detail}</p> : null}
      </div>
      {action}
    </li>
  );
}

/**
 * Every account Rearvy can act through, in one place: tools to connect (a
 * two-column grid), everything already connected or saved under Logins, and
 * the API keys.
 */
export function AccountsPanel({
  initialConnection,
  onOpenApiKeys,
}: {
  initialConnection?: "gmail" | "youtube";
  onOpenApiKeys: () => void;
}) {
  const { confirm, confirmDialog } = useConfirm();
  const [filter, setFilter] = useState<AccountFilter>("all");
  const [logins, setLogins] = useState<LoginHandle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Connected services are listed with the logins; the panel renders them here.
  const [connectedEl, setConnectedEl] = useState<HTMLDivElement | null>(null);
  const [connectedCount, setConnectedCount] = useState<number | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const loginPayload = await authedJson("/api/work/logins");
      setLogins(Array.isArray(loginPayload.logins) ? (loginPayload.logins as LoginHandle[]) : []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load your accounts.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const forget = async (login: LoginHandle) => {
    const name = siteDisplayName(login.site);
    const confirmed = await confirm({
      title: `Forget the ${name} login?`,
      description: `Rearvy will no longer be able to sign in to ${login.site} for you. You can save it again any time.`,
      confirmLabel: "Forget login",
      destructive: true,
    });
    if (!confirmed) return;
    setBusyId(login.id);
    try {
      await authedJson(`/api/work/logins/${encodeURIComponent(login.id)}`, { method: "DELETE" });
      setLogins((current) => current.filter((entry) => entry.id !== login.id));
    } catch (deleteError) {
      toast.error(deleteError instanceof Error ? deleteError.message : "Could not forget that login.");
    } finally {
      setBusyId(null);
    }
  };

  const showConnections = filter === "all" || filter === "connections";
  const showLogins = filter === "all" || filter === "logins";
  const showKeys = filter === "all" || filter === "apikeys";

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label="Account type"
        className="inline-flex flex-wrap gap-1 rounded-full border border-border/60 bg-muted/40 p-1"
      >
        {FILTERS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={filter === entry.id}
            onClick={() => setFilter(entry.id)}
            className={cn(
              "rounded-full px-4 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              filter === entry.id ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {entry.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading your accounts…
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {showConnections ? (
        <section
          aria-label="Rearvy Ecosystem"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/40 px-4 py-3"
        >
          <div className="flex min-w-0 items-center gap-3">
            <Image
              src="/brands/glims.svg"
              alt="Glims"
              width={34}
              height={34}
              className="h-8 w-8 shrink-0 rounded-lg"
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-foreground">Glims</p>
              <p className="truncate text-xs text-muted-foreground">
                Rearvy Labs social platform · Connected via Rearvy Authentication &amp; Rearvy AI
              </p>
            </div>
          </div>
          <Button variant="outline" size="sm" className="rounded-full" asChild>
            <Link href="/apps/glims">
              Open in Rearvy
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </section>
      ) : null}

      {showConnections || showLogins ? (
        <section aria-label="Connections" className={showConnections ? undefined : "contents"}>
          <IntegrationsPanel
            key={initialConnection ?? "accounts"}
            initialConnection={initialConnection}
            embedded
            basePath="/settings?tab=accounts"
            showConnect={showConnections}
            connectedContainer={showLogins ? connectedEl : filter === "connections" ? undefined : null}
            onConnectedCountChange={setConnectedCount}
          />
        </section>
      ) : null}

      {showConnections ? <AgentChannelsCard /> : null}
      {showConnections ? <AgentReviewCard /> : null}

      {!loading && showLogins ? (
        <section aria-label="Logins">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Logins</h3>
          <div ref={setConnectedEl} />
          {logins.length === 0 && connectedCount ? null : logins.length === 0 ? (
            <p className="py-2 text-sm text-muted-foreground">
              No saved logins. When Rearvy needs to sign in somewhere it will ask, and the password goes straight to the
              encrypted vault.
            </p>
          ) : (
            <ul className={cn("divide-y divide-border/60", connectedCount ? "border-t border-border/60" : undefined)}>
              {logins.map((login) => (
                <Row
                  key={login.id}
                  title={login.site}
                  subtitle={login.username}
                  detail={describeUse(login)}
                  action={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={busyId === login.id}
                      onClick={() => void forget(login)}
                      aria-label={`Forget the ${login.site} login`}
                      className="rounded-full"
                    >
                      {busyId === login.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    </Button>
                  }
                />
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {!loading && showLogins ? <WebApiSites /> : null}

      {showKeys ? (
        <section aria-label="API keys">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">API keys</h3>
          <ServiceApiKeys />
          <div className="flex items-center justify-between gap-3 border-t border-border/60 py-2">
            <p className="text-sm text-muted-foreground">Rearvy&apos;s own keys, for using Rearvy from your code.</p>
            <Button type="button" variant="outline" size="sm" onClick={onOpenApiKeys} className="rounded-full">
              <KeyRound className="h-4 w-4" />
              Manage keys
            </Button>
          </div>
        </section>
      ) : null}

      {confirmDialog}
    </div>
  );
}
