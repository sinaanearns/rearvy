"use client";

import Link from "next/link";
import { ArrowUpRight, Globe2, Loader2, PlugZap, RefreshCw } from "lucide-react";

import { cn } from "@/lib/utils";
import type { ConnectedWorkspaceApp } from "@/lib/workspace/connected-apps";
import { useWorkspaceApps } from "./workspace-apps-context";

type WorkspaceAppsPanelProps = {
  onSelectApp?: (app: ConnectedWorkspaceApp) => void;
};

function AppIcon({ app }: { app: ConnectedWorkspaceApp }) {
  const Icon = app.kind === "website" ? Globe2 : PlugZap;
  return <Icon className="h-4 w-4" aria-hidden="true" />;
}

function AppCard({
  app,
  onSelectApp,
}: {
  app: ConnectedWorkspaceApp;
  onSelectApp?: (app: ConnectedWorkspaceApp) => void;
}) {
  const statusLabel = app.status === "active" ? "Connected" : "Needs attention";
  const content = (
    <>
      <div className="flex min-w-0 items-start gap-3">
        <div
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border",
            app.status === "active"
              ? "border-emerald-400/20 bg-emerald-400/10 text-emerald-300"
              : "border-amber-400/20 bg-amber-400/10 text-amber-300"
          )}
        >
          <AppIcon app={app} />
        </div>
        <div className="min-w-0 flex-1 text-left">
          <div className="flex min-w-0 items-center gap-2">
            <p className="truncate text-sm font-medium text-foreground">{app.name}</p>
            <span
              className={cn(
                "h-1.5 w-1.5 shrink-0 rounded-full",
                app.status === "active" ? "bg-emerald-400" : "bg-amber-400"
              )}
              aria-hidden="true"
            />
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{app.detail}</p>
          <p
            className={cn(
              "mt-2 text-[11px] font-medium",
              app.status === "active" ? "text-emerald-300" : "text-amber-300"
            )}
          >
            {statusLabel}
          </p>
        </div>
        <ArrowUpRight
          className="h-4 w-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      </div>
    </>
  );

  const className =
    "block w-full rounded-xl border border-border/70 bg-background/35 p-3 text-left outline-none hover:border-primary/40 hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring";

  if (onSelectApp) {
    return (
      <button
        type="button"
        className={className}
        onClick={() => onSelectApp(app)}
        aria-label={"Use " + app.name + " in the workspace"}
      >
        {content}
      </button>
    );
  }

  return (
    <Link
      href="/settings?tab=accounts"
      className={className}
      aria-label={"Manage " + app.name + " connection"}
    >
      {content}
    </Link>
  );
}

export function WorkspaceAppsPanel({ onSelectApp }: WorkspaceAppsPanelProps) {
  const { apps, error, loading, refresh } = useWorkspaceApps();

  return (
    <section
      aria-labelledby="workspace-connected-apps-heading"
      className="rounded-2xl border border-border/70 bg-card/40 p-4 shadow-sm sm:p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
            Workspace context
          </p>
          <h2 id="workspace-connected-apps-heading" className="mt-1 text-lg font-semibold">
            Connected apps
          </h2>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Choose the websites, services, and projects Rearvy can use for this work.
          </p>
        </div>
        <button
          type="button"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
          onClick={() => void refresh()}
          disabled={loading}
          aria-label="Refresh connected apps"
          title="Refresh connected apps"
        >
          <RefreshCw
            className={cn("h-4 w-4", loading && "animate-spin")}
            aria-hidden="true"
          />
        </button>
      </div>

      {loading ? (
        <div className="mt-5 flex items-center gap-2 rounded-xl border border-dashed border-border/70 p-5 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Loading connected apps…
        </div>
      ) : error ? (
        <div
          role="alert"
          className="mt-5 rounded-xl border border-amber-400/20 bg-amber-400/5 p-4 text-xs leading-5 text-amber-200"
        >
          {error}
        </div>
      ) : apps.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-border/70 p-5">
          <p className="text-sm font-medium">No apps connected yet</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Connect a website or service so one goal can use more of your business context.
          </p>
          <Link
            href="/settings?tab=accounts"
            className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Manage connections
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      ) : (
        <ul className="mt-5 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-1">
          {apps.map((app) => (
            <li key={app.id}>
              <AppCard app={app} onSelectApp={onSelectApp} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
