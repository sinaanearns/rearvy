"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Loader2, Plus, X } from "lucide-react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";
import { AutomationIcon } from "./automation-icons";
import { automationsApi } from "./automations-api";

type Provider = "composio" | "zapier" | "n8n" | "custom";

type Connection = {
  id: string;
  provider: Provider;
  name: string;
  host: string;
  healthy: boolean;
  toolCount: number;
  testedAt: string | null;
};

const LOOK: Record<Provider, { icon: string; color: string }> = {
  composio: { icon: "zap", color: "slate" },
  zapier: { icon: "zap", color: "orange" },
  n8n: { icon: "workflow", color: "pink" },
  custom: { icon: "cpu", color: "default" },
};

function AddConnectorDialog({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: () => void }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName("");
    setUrl("");
    setBusy(false);
  }, [open]);

  async function add() {
    setBusy(true);
    try {
      const result = await automationsApi<{ connection: Connection } | { signInUrl: string }>("/api/automations/connections", {
        method: "POST",
        body: JSON.stringify({ name, url }),
      });
      if ("signInUrl" in result) {
        // The server signs people in itself (OAuth) and sends them back here when done.
        window.location.assign(result.signInUrl);
        return;
      }
      toast.success(`${result.connection.name} connected with ${result.connection.toolCount} tools.`);
      onAdded();
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not connect.");
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent showCloseButton={false} className="gap-0 rounded-2xl p-6 sm:max-w-xl">
        <div className="flex items-center justify-between">
          <DialogTitle className="text-lg font-semibold">Custom Connector</DialogTitle>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
            <X className="size-5" />
          </button>
        </div>
        <DialogDescription className="mt-4 text-sm text-muted-foreground">Enter a custom name and an MCP server URL</DialogDescription>
        <form
          className="mt-5 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <label className="block space-y-2">
            <span className="text-sm text-muted-foreground">Name</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value.slice(0, 40))}
              placeholder="composio"
              autoFocus
              autoComplete="off"
              className="h-11 w-full rounded-xl border border-border/70 bg-transparent px-4 text-sm font-medium outline-none focus-visible:border-[#0a84ff] focus-visible:ring-1 focus-visible:ring-[#0a84ff]"
            />
          </label>
          <label className="block space-y-2">
            <span className="text-sm text-muted-foreground">Server URL</span>
            <input
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://connect.composio.dev/mcp"
              autoComplete="off"
              spellCheck={false}
              className="h-11 w-full rounded-xl border border-border/70 bg-transparent px-4 text-sm font-medium outline-none focus-visible:border-[#0a84ff] focus-visible:ring-1 focus-visible:ring-[#0a84ff]"
            />
          </label>
          <div className="flex items-center justify-between pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-border/70 px-4 py-2 text-sm font-medium transition-colors hover:bg-accent"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!url.trim() || busy}
              className="inline-flex items-center gap-2 rounded-xl bg-foreground px-4 py-2 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              Add Connector
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** MCP connectors (Composio, Zapier, n8n or any other) whose tools automations can use. */
export function ConnectionsPanel() {
  const { confirm, confirmDialog } = useConfirm();
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await automationsApi<{ connections: Connection[] }>("/api/automations/connections");
      setConnections(result.connections);
    } catch (error) {
      setConnections([]);
      toast.error(error instanceof Error ? error.message : "Could not load connectors.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Coming back from a sign-in page: say how it went, then tidy the address bar.
  useEffect(() => {
    const url = new URL(window.location.href);
    const connected = url.searchParams.get("connected");
    const failed = url.searchParams.get("connectionError");
    if (!connected && !failed) return;
    if (connected) toast.success(`${connected} connected.`);
    if (failed) toast.error(failed);
    url.searchParams.delete("connected");
    url.searchParams.delete("connectionError");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);

  async function remove(connection: Connection) {
    const ok = await confirm({
      title: `Remove ${connection.name}?`,
      description: "Automations will no longer be able to use its tools.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!ok) return;
    setBusy(connection.id);
    try {
      await automationsApi(`/api/automations/connections?id=${encodeURIComponent(connection.id)}`, { method: "DELETE" });
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not remove it.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-label="Connectors" className="space-y-3">
      {confirmDialog}
      <AddConnectorDialog open={adding} onClose={() => setAdding(false)} onAdded={() => void load()} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold">Connectors</h2>
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="inline-flex items-center gap-1.5 rounded-full bg-accent px-3.5 py-1.5 text-sm font-medium transition-colors hover:bg-accent/70"
        >
          <Plus className="size-4" aria-hidden /> Add connector
        </button>
      </div>
      {connections === null ? (
        <div className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Loading…
        </div>
      ) : connections.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Add Composio, Zapier, n8n or any MCP server, then mention it in an automation&apos;s instructions.
        </p>
      ) : (
        <ul className="overflow-hidden rounded-xl border border-border/70 bg-card">
          {connections.map((connection) => (
            <li key={connection.id} className="flex items-center gap-3 border-t border-border/50 px-4 py-3 first:border-t-0">
              <AutomationIcon appearance={LOOK[connection.provider]} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{connection.name}</p>
                <p className="truncate text-xs text-muted-foreground">{connection.host}</p>
              </div>
              <span className={cn("inline-flex shrink-0 items-center gap-1 text-xs", connection.healthy ? "text-emerald-500" : "text-amber-500")}>
                <CheckCircle2 className="size-3.5" aria-hidden />
                {connection.healthy ? `${connection.toolCount} tools` : "Needs attention"}
              </span>
              <button
                type="button"
                onClick={() => void remove(connection)}
                disabled={busy === connection.id}
                className="shrink-0 rounded-full px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-60"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
