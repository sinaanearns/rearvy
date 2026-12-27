"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import type { BusinessOverview } from "@/lib/insights/business-overview";
import type { BusinessStatus } from "@/lib/insights/business-status";
import { cn } from "@/lib/utils";
import { formatChange, formatMoney, insightsFetch } from "./insights-api";

type OverviewPayload = {
  overview: BusinessOverview;
  currency: string | null;
  truncated: boolean;
  profile: { name: string; type: string };
  connected: Array<{ provider: string; status: string }>;
};

function Tile({ label, value, note, tone }: { label: string; value: string; note?: string | null; tone?: "good" | "bad" }) {
  return (
    <Card className="gap-1 border-border/50 p-4 shadow-sm">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tracking-tight">{value}</p>
      {note ? (
        <p className={cn("text-xs", tone === "good" && "text-emerald-500", tone === "bad" && "text-rose-500", !tone && "text-muted-foreground")}>{note}</p>
      ) : null}
    </Card>
  );
}

const SEVERITY_STYLE = { high: "border-rose-500/40 text-rose-500", medium: "border-amber-500/40 text-amber-500", low: "border-border text-muted-foreground" } as const;

const WORKER_STATE = {
  working: { label: "Working", style: "border-emerald-500/40 text-emerald-500" },
  "needs-you": { label: "Needs you", style: "border-amber-500/40 text-amber-500" },
  failing: { label: "Problem", style: "border-rose-500/40 text-rose-500" },
  idle: { label: "Idle", style: "border-border text-muted-foreground" },
} as const;

/** Who is on the team, what they are doing, who the customers are and what is connected. */
function StatusPanel({ status }: { status: BusinessStatus }) {
  const { business, employees, clients } = status;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile
          label="Employees"
          value={String(employees.total)}
          note={employees.total === 0 ? "None yet" : `${employees.working} working · ${employees.idle} idle`}
        />
        <Tile
          label="Waiting on you"
          value={String(employees.needYou + employees.openQuestions)}
          note={employees.failing > 0 ? `${employees.failing} with a problem` : "Approvals and questions"}
          tone={employees.failing > 0 ? "bad" : undefined}
        />
        <Tile
          label={`Customers, last ${clients.windowDays} days`}
          value={clients.connected || clients.customers > 0 ? String(clients.customers) : "—"}
          note={
            clients.connected || clients.customers > 0
              ? `${clients.returning} returning · ${clients.newCustomers} new`
              : "No store connected"
          }
        />
        <Tile
          label="Connected apps"
          value={String(business.connected)}
          note={business.needAttention.length > 0 ? `Needs attention: ${business.needAttention.join(", ")}` : business.connected === 0 ? "Nothing connected" : "All working"}
          tone={business.needAttention.length > 0 ? "bad" : undefined}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="gap-3 border-border/50 p-5 shadow-sm">
          <h2 className="text-sm font-semibold">Employees</h2>
          {employees.workers.length === 0 ? (
            <p className="text-sm text-muted-foreground">No employees on your roster yet.</p>
          ) : (
            <ul className="divide-y divide-border/60">
              {employees.workers.map((worker) => (
                <li key={worker.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      {worker.name}
                      {worker.title ? <span className="font-normal text-muted-foreground"> · {worker.title}</span> : null}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {worker.doing ?? (worker.lastActiveAt ? `Last active ${new Date(worker.lastActiveAt).toLocaleDateString()}` : "No work yet")}
                    </p>
                  </div>
                  <Badge variant="outline" className={cn("shrink-0 text-[10px] uppercase", WORKER_STATE[worker.state].style)}>
                    {WORKER_STATE[worker.state].label}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="gap-3 border-border/50 p-5 shadow-sm">
          <h2 className="text-sm font-semibold">Clients</h2>
          {clients.connected || clients.customers > 0 ? (
            <ul className="space-y-1 text-sm">
              <li>{clients.customers} {clients.customers === 1 ? "customer" : "customers"} ordered in the last {clients.windowDays} days.</li>
              <li className="text-muted-foreground">{clients.returning} came back, {clients.newCustomers} ordered once.</li>
              {clients.unidentifiedOrders > 0 ? (
                <li className="text-xs text-muted-foreground">{clients.unidentifiedOrders} orders had no customer details, so they are not counted.</li>
              ) : null}
              <li className="text-xs text-muted-foreground">
                {clients.lastOrderAt ? `Last order ${new Date(clients.lastOrderAt).toLocaleDateString()}.` : "No orders have synced yet."}
              </li>
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              Rearvy learns about your customers from a connected store.{" "}
              <Link href="/settings?tab=accounts" className="font-medium text-foreground underline underline-offset-4">Connect a store or app</Link>
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}

export function BusinessTab() {
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [status, setStatus] = useState<BusinessStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    insightsFetch<OverviewPayload>("/api/insights/overview")
      .then(setData)
      .catch((loadError) => setError(loadError instanceof Error ? loadError.message : "Could not load."));
    // The status panel is extra: if it fails the sales view still works.
    insightsFetch<{ status: BusinessStatus }>("/api/insights/status")
      .then((payload) => setStatus(payload.status))
      .catch(() => setStatus(null));
  }, []);

  if (error) return <p role="alert" className="text-sm text-destructive">{error}</p>;
  if (!data) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Reading your business data…
      </div>
    );
  }

  const { overview, currency } = data;
  const money = (value: number) => formatMoney(value, currency);
  const trend = (pct: number | null) => (pct === null ? undefined : pct >= 0 ? ("good" as const) : ("bad" as const));

  if (!overview.hasData) {
    // No sales to chart: show the status of the team and customers instead of an empty sales card.
    return (
      <div className="space-y-4">
        {status ? <StatusPanel status={status} /> : null}
        <p className="text-xs text-muted-foreground">
          Revenue, best sellers and early warning signs appear here once orders sync from a connected store.
          {data.connected.length > 0 ? ` Connected so far: ${data.connected.map((entry) => entry.provider).join(", ")}.` : ""}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {status ? <StatusPanel status={status} /> : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="Revenue, last 30 days" value={money(overview.revenue)} note={formatChange(overview.revenueChangePct)} tone={trend(overview.revenueChangePct)} />
        <Tile label="Orders" value={String(overview.orders)} note={formatChange(overview.ordersChangePct)} tone={trend(overview.ordersChangePct)} />
        <Tile label="Average order" value={overview.averageOrderValue === null ? "—" : money(overview.averageOrderValue)} />
        <Tile
          label="Customers who came back"
          value={overview.repeatCustomerRate === null ? "—" : `${overview.repeatCustomerRate}%`}
          note={overview.repeatCustomerRate === null ? "Needs at least 10 identified customers" : undefined}
        />
      </div>

      {data.truncated ? <p className="text-xs text-muted-foreground">Only the most recent orders were read, so figures may be slightly low.</p> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="gap-3 border-border/50 p-5 shadow-sm">
          <h2 className="text-sm font-semibold">Best sellers</h2>
          {overview.topProducts.length === 0 ? (
            <p className="text-sm text-muted-foreground">No product detail in these orders.</p>
          ) : (
            <ul className="divide-y divide-border/60">
              {overview.topProducts.map((product) => (
                <li key={product.title} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0 truncate">{product.title}</span>
                  <span className="shrink-0 text-muted-foreground">{money(product.revenue)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="gap-3 border-border/50 p-5 shadow-sm">
          <h2 className="text-sm font-semibold">Early warning signs</h2>
          {overview.scan.signals.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {overview.scan.confidence === "low" ? "Too little data to judge yet." : "Nothing concerning in the last 30 days."}
            </p>
          ) : (
            <ul className="space-y-3">
              {overview.scan.signals.map((signal) => (
                <li key={signal.id} className="space-y-1 text-sm">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className={cn("text-[10px] uppercase", SEVERITY_STYLE[signal.severity])}>{signal.severity}</Badge>
                    <span className="font-medium">{signal.title}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">{signal.evidence}</p>
                  <p className="text-xs">{signal.suggestedAction}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card className="gap-2 border-border/50 p-5 shadow-sm">
        <h2 className="text-sm font-semibold">Not checked yet</h2>
        <p className="text-xs text-muted-foreground">These need information Rearvy does not have, so nothing is guessed about them.</p>
        <ul className="grid gap-2 sm:grid-cols-2">
          {overview.scan.notAssessed.map((item) => (
            <li key={item.area} className="text-sm">
              <span className="font-medium">{item.area}</span>
              <span className="block text-xs text-muted-foreground">{item.needs}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
