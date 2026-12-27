"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Mail, MessageCircle } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { getIdToken } from "@/lib/firebase/auth";
import { AGENT_CHAT_PROVIDERS } from "@/lib/work/agent/agent-chat-providers";

type CatalogEntry = { provider: string; label: string; status: string; inbox?: string | null };
type Connection = { id: string; provider: string; agent_link?: { sender_id?: string } | null };
type PendingCode = { provider: string; code: string; instruction: string; expiresInMinutes: number };

async function authedJson(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const token = await getIdToken();
  if (!token) throw new Error("Sign in first.");
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "That did not work.");
  return payload;
}

/**
 * Message your agent from a chat app or from email. Only channels this
 * deployment has credentials for are offered. Linking proves you control the
 * account: Rearvy gives a one-time code and you send it from the account you
 * want to use (for email, from your own address to the agent's inbox).
 */
export function AgentChannelsCard() {
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingCode | null>(null);

  const load = useCallback(async () => {
    try {
      const payload = await authedJson("/api/work/channels");
      setCatalog(Array.isArray(payload.catalog) ? (payload.catalog as CatalogEntry[]) : []);
      setConnections(Array.isArray(payload.connections) ? (payload.connections as Connection[]) : []);
    } catch {
      // The card is optional; without the list it simply stays hidden.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const offered = catalog.filter(
    (entry) => entry.status === "configured" && (AGENT_CHAT_PROVIDERS as readonly string[]).includes(entry.provider)
  );
  if (offered.length === 0) return null;

  const startLink = async (entry: CatalogEntry) => {
    setBusy(entry.provider);
    try {
      let connection = connections.find((candidate) => candidate.provider === entry.provider);
      if (!connection) {
        const created = await authedJson("/api/work/channels", {
          method: "POST",
          body: JSON.stringify({ provider: entry.provider }),
        });
        connection = created.connection as Connection;
      }
      const linked = await authedJson(`/api/work/channels/${encodeURIComponent(connection.id)}`, {
        method: "POST",
        body: JSON.stringify({ action: "link" }),
      });
      const where = entry.provider === "email" && entry.inbox ? ` to ${entry.inbox}` : "";
      setPending({
        provider: entry.provider,
        code: String(linked.code),
        instruction: `Send ${String(linked.code)}${where} from the ${entry.provider === "email" ? "email address" : "account"} you want to use.`,
        expiresInMinutes: Number(linked.expiresInMinutes) || 15,
      });
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not start linking.");
    } finally {
      setBusy(null);
    }
  };

  const unlink = async (connection: Connection) => {
    setBusy(connection.provider);
    try {
      await authedJson(`/api/work/channels/${encodeURIComponent(connection.id)}`, {
        method: "POST",
        body: JSON.stringify({ action: "unlink" }),
      });
      setPending(null);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not unlink.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-label="Message your agent" className="space-y-1">
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Message your agent</h3>
      <p className="pb-1 text-xs text-muted-foreground">
        Chat with your agent from where you already are. It answers like it does here and asks before anything sensitive.
      </p>
      <ul className="divide-y divide-border/60">
        {offered.map((entry) => {
          const connection = connections.find((candidate) => candidate.provider === entry.provider);
          const linkedAs = connection?.agent_link?.sender_id ?? null;
          const code = pending?.provider === entry.provider ? pending : null;
          const Icon = entry.provider === "email" ? Mail : MessageCircle;
          return (
            <li key={entry.provider} className="flex flex-wrap items-center gap-3 py-3">
              <Icon className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground">{entry.label}</p>
                <p className="text-xs text-muted-foreground">
                  {code
                    ? `${code.instruction} The code works for ${code.expiresInMinutes} minutes.`
                    : linkedAs
                      ? `Linked to ${linkedAs}`
                      : "Not linked yet"}
                </p>
              </div>
              {linkedAs && connection ? (
                <Button type="button" variant="outline" size="sm" disabled={busy === entry.provider} onClick={() => void unlink(connection)}>
                  Unlink
                </Button>
              ) : (
                <Button type="button" size="sm" disabled={busy === entry.provider} onClick={() => void startLink(entry)}>
                  {busy === entry.provider ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  {code ? "New code" : "Link"}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
