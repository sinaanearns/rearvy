"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { SiteLogo } from "@/components/ui/site-logo";
import { getIdToken } from "@/lib/firebase/auth";

type WebApiSiteRow = {
  site: string;
  name: string;
  baseUrl: string | null;
  learned: boolean;
  operations: number | null;
  signedIn: boolean;
};

async function authedJson(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const token = await getIdToken();
  if (!token) throw new Error("Sign in to manage your website APIs.");
  const response = await fetch(url, { ...init, cache: "no-store", headers: { Authorization: `Bearer ${token}` } });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "That did not work.");
  return payload;
}

function describe(row: WebApiSiteRow) {
  const parts: string[] = [];
  if (row.learned && row.operations !== null) parts.push(`${row.operations} operation${row.operations === 1 ? "" : "s"} taught`);
  if (row.signedIn) parts.push("signed in");
  return parts.join(" · ");
}

/**
 * Websites Rearvy calls as APIs for the owner: sites their agents taught and
 * sites they signed in to. Removing one deletes the sign-in and what was
 * learned, on Rearvy's servers and, at its next use, in the desktop app.
 * Renders nothing until there is something to show.
 */
export function WebApiSites() {
  const { confirm, confirmDialog } = useConfirm();
  const [sites, setSites] = useState<WebApiSiteRow[]>([]);
  const [busySite, setBusySite] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const payload = await authedJson("/api/web-apis/sites");
      setSites(Array.isArray(payload.sites) ? (payload.sites as WebApiSiteRow[]) : []);
    } catch {
      setSites([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const remove = async (row: WebApiSiteRow) => {
    const confirmed = await confirm({
      title: `Remove ${row.name}?`,
      description: row.signedIn
        ? `Rearvy forgets your ${row.name} sign-in and anything it learned there. Agents can still use the site's public pages.`
        : `Rearvy forgets what it learned about ${row.name}. An agent can teach it again any time.`,
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!confirmed) return;
    setBusySite(row.site);
    try {
      await authedJson(`/api/web-apis/sites?site=${encodeURIComponent(row.site)}`, { method: "DELETE" });
      setSites((current) => current.filter((entry) => entry.site !== row.site));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not remove that site.");
    } finally {
      setBusySite(null);
    }
  };

  if (sites.length === 0) return confirmDialog;

  return (
    <section aria-label="Website APIs">
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Website APIs</h3>
      <ul className="divide-y divide-border/60">
        {sites.map((row) => (
          <li key={row.site} className="flex items-center gap-3 py-3">
            <SiteLogo site={row.baseUrl ? new URL(row.baseUrl).hostname : row.site} name={row.name} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-foreground">{row.name}</p>
              <p className="truncate text-xs text-muted-foreground">{describe(row)}</p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={busySite === row.site}
              onClick={() => void remove(row)}
              aria-label={`Remove ${row.name}`}
              className="rounded-full"
            >
              {busySite === row.site ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            </Button>
          </li>
        ))}
      </ul>
      {confirmDialog}
    </section>
  );
}
