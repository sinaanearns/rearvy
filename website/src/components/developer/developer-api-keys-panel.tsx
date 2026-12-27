"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Check,
  CircleDollarSign,
  Copy,
  KeyRound,
  Loader2,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { readResponseJsonRecord } from "@/lib/api/request-body";
import { CONTACT_MAILTO } from "@/lib/utils/constants";

type ApiKey = {
  id: string;
  label: string;
  key_preview: string;
  status: "active" | "revoked";
  scopes: string[];
  request_count: number;
  created_at: string;
  last_used_at: string | null;
};

type ApiCreditBalance = {
  available_display: string;
  status: "healthy" | "warning" | "critical" | "empty";
  status_label: string;
  thresholds: {
    warning_below_usd: number;
    critical_at_or_below_usd: number;
  };
};

function creditTone(status: ApiCreditBalance["status"]) {
  switch (status) {
    case "healthy":
      return "border-emerald-300/50 bg-emerald-100/40 text-emerald-900 dark:border-emerald-300/25 dark:bg-emerald-300/10 dark:text-emerald-100";
    case "warning":
      return "border-amber-300/50 bg-amber-100/50 text-amber-900 dark:border-amber-300/25 dark:bg-amber-300/10 dark:text-amber-100";
    case "critical":
    case "empty":
      return "border-red-300/50 bg-red-100/50 text-red-900 dark:border-red-300/25 dark:bg-red-300/10 dark:text-red-100";
  }
}

function formatDate(value: string | null) {
  if (!value) return "Never";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "Unknown" : parsed.toLocaleDateString();
}

function readErrorMessage(payload: Record<string, unknown>, fallback: string) {
  return typeof payload.error === "string" ? payload.error : fallback;
}

export function DeveloperApiKeysPanel() {
  const { user } = useAuth();
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [creditBalance, setCreditBalance] = useState<ApiCreditBalance | null>(null);
  const [creditsLoading, setCreditsLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newKeyLabel, setNewKeyLabel] = useState("");
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [identityNotice, setIdentityNotice] = useState<string | null>(null);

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

  const loadKeys = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const response = await authorizedFetch("/api/developer/keys");
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) {
        throw new Error(readErrorMessage(payload, "Failed to load API keys"));
      }
      setKeys(Array.isArray(payload.keys) ? (payload.keys as ApiKey[]) : []);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load API keys");
    } finally {
      setLoading(false);
    }
  }, [authorizedFetch, user]);

  const loadCredits = useCallback(async () => {
    if (!user) return;
    setCreditsLoading(true);
    try {
      const response = await authorizedFetch("/api/developer/credits");
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) {
        throw new Error(readErrorMessage(payload, "Failed to load API credit balance"));
      }
      const balance = payload.credit_balance;
      if (!balance || typeof balance !== "object" || Array.isArray(balance)) {
        throw new Error("The API credit balance response was invalid.");
      }
      setCreditBalance(balance as ApiCreditBalance);
    } catch (error) {
      setCreditBalance(null);
      toast.error(
        error instanceof Error ? error.message : "Failed to load API credit balance"
      );
    } finally {
      setCreditsLoading(false);
    }
  }, [authorizedFetch, user]);

  useEffect(() => {
    void loadKeys();
    void loadCredits();
  }, [loadCredits, loadKeys]);

  async function handleCreate() {
    setCreating(true);
    setIdentityNotice(null);
    try {
      const response = await authorizedFetch("/api/developer/keys", {
        method: "POST",
        body: JSON.stringify({ label: newKeyLabel }),
      });
      const payload = await readResponseJsonRecord(response);

      if (!response.ok) {
        throw new Error(readErrorMessage(payload, "Failed to create API key"));
      }

      // A refused nickname still produces a key — under the canonical name.
      if (payload.label_rejected && typeof payload.label_notice === "string") {
        setIdentityNotice(payload.label_notice);
        toast.warning(payload.label_notice);
      } else {
        toast.success("Rearvy API key created");
      }

      setRevealedKey(typeof payload.key === "string" ? payload.key : null);
      setNewKeyLabel("");
      await Promise.all([loadKeys(), loadCredits()]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to create API key");
    } finally {
      setCreating(false);
    }
  }

  async function handleRename(keyId: string) {
    setIdentityNotice(null);
    try {
      const response = await authorizedFetch(`/api/developer/keys/${keyId}`, {
        method: "PATCH",
        body: JSON.stringify({ label: renameValue }),
      });
      const payload = await readResponseJsonRecord(response);

      if (!response.ok) {
        throw new Error(readErrorMessage(payload, "Failed to rename API key"));
      }

      if (payload.label_rejected && typeof payload.label_notice === "string") {
        setIdentityNotice(payload.label_notice);
        toast.warning(payload.label_notice);
      } else {
        toast.success("Key renamed");
      }

      setRenamingId(null);
      setRenameValue("");
      await loadKeys();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to rename API key");
    }
  }

  async function handleRevoke(keyId: string) {
    try {
      const response = await authorizedFetch(`/api/developer/keys/${keyId}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        const payload = await readResponseJsonRecord(response);
        throw new Error(readErrorMessage(payload, "Failed to revoke API key"));
      }
      toast.success("Key revoked");
      await loadKeys();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to revoke API key");
    }
  }

  async function copyRevealedKey() {
    if (!revealedKey) return;
    try {
      await navigator.clipboard.writeText(revealedKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  }

  return (
    <div className="space-y-8">
      <div
        className={cn(
          "rounded-xl border px-5 py-4",
          creditBalance ? creditTone(creditBalance.status) : "border-border/60 bg-muted/30 text-foreground dark:border-white/10"
        )}
        aria-live="polite"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <CircleDollarSign className="h-4 w-4 shrink-0" aria-hidden="true" />
              <p className="text-sm font-medium">API credit balance</p>
              {creditBalance && (
                <Badge
                  variant="outline"
                  className="border-current bg-transparent text-[10px] uppercase tracking-wide"
                >
                  {creditBalance.status_label}
                </Badge>
              )}
            </div>
            <p className="mt-2 text-3xl font-semibold tabular-nums">
              {creditsLoading ? "Loading…" : creditBalance?.available_display ?? "Unavailable"}
            </p>
            <p className="mt-1 text-xs leading-5 opacity-80">
              Shared by every active key. At $0, requests stop before a provider is called. Every day your balance is topped up to $5.00 if it has fallen below it.
            </p>
          </div>
          <Button asChild size="sm" className="shrink-0">
            <a href={CONTACT_MAILTO}>
              Request more credit
            </a>
          </Button>
        </div>
      </div>

      {identityNotice && (
        <div className="flex items-start gap-3 rounded-[8px] border border-amber-300/50 bg-amber-100/40 p-4 text-amber-900 dark:border-amber-300/25 dark:bg-amber-300/10 dark:text-amber-100">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p className="text-xs leading-5">{identityNotice}</p>
        </div>
      )}

      {revealedKey && (
        <div className="rounded-[8px] border border-emerald-300/50 bg-emerald-100/40 p-4 dark:border-emerald-300/25 dark:bg-emerald-300/10">
          <p className="text-xs font-semibold text-emerald-900 dark:text-emerald-100">
            Copy this key now — it is shown once and cannot be recovered.
          </p>
          <div className="mt-3 flex items-center gap-2">
            <code className="min-w-0 flex-1 overflow-x-auto rounded-[6px] bg-background/80 px-3 py-2 font-mono text-xs">
              {revealedKey}
            </code>
            <Button size="sm" variant="outline" onClick={copyRevealedKey} className="shrink-0">
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            </Button>
          </div>
          <Button
            size="sm"
            variant="ghost"
            className="mt-2 h-7 px-2 text-xs"
            onClick={() => setRevealedKey(null)}
          >
            Done
          </Button>
        </div>
      )}

      <div className="space-y-3">
        <Label htmlFor="newKeyLabel">Create a key</Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id="newKeyLabel"
            value={newKeyLabel}
            onChange={(event) => setNewKeyLabel(event.target.value)}
            placeholder="Nickname, e.g. laptop or CI (optional)"
            maxLength={60}
          />
          <Button onClick={handleCreate} disabled={creating} className="shrink-0">
            {creating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Create key
          </Button>
        </div>

        <p className="text-xs text-muted-foreground">
          A nickname only helps you tell your own keys apart. Naming a key after another provider or
          model is refused — it stays the Rearvy API key.
        </p>
      </div>

      <div className="space-y-2">
        {loading ? (
          <div className="flex items-center gap-2 rounded-[8px] border border-border/70 p-4 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading keys…
          </div>
        ) : keys.length === 0 ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            No keys yet. Create one to start calling the Rearvy API.
          </div>
        ) : (
          keys.map((apiKey) => (
            <div
              key={apiKey.id}
              className={cn(
                "border-b border-border/50 py-4 dark:border-white/[0.07]",
                apiKey.status === "revoked" && "opacity-60"
              )}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1">
                  {renamingId === apiKey.id ? (
                    <div className="flex items-center gap-2">
                      <Input
                        value={renameValue}
                        onChange={(event) => setRenameValue(event.target.value)}
                        className="h-8 max-w-xs"
                        maxLength={60}
                        autoFocus
                      />
                      <Button size="sm" className="h-8" onClick={() => handleRename(apiKey.id)}>
                        Save
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8"
                        onClick={() => setRenamingId(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {apiKey.label}
                      </p>
                      {apiKey.status === "revoked" && (
                        <Badge variant="destructive" className="text-[10px]">
                          Revoked
                        </Badge>
                      )}
                    </div>
                  )}
                  <code className="block font-mono text-xs text-muted-foreground">
                    {apiKey.key_preview}
                  </code>
                  <p className="text-xs text-muted-foreground">
                    Created {formatDate(apiKey.created_at)} · Last used{" "}
                    {formatDate(apiKey.last_used_at)} · {apiKey.request_count} requests
                  </p>
                </div>

                {apiKey.status === "active" && renamingId !== apiKey.id && (
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setRenamingId(apiKey.id);
                        setRenameValue(apiKey.label);
                      }}
                    >
                      Rename
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:text-destructive"
                      onClick={() => handleRevoke(apiKey.id)}
                      aria-label="Revoke key"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="border-t border-border/50 pt-6 dark:border-white/[0.07]">
        <p className="text-sm font-medium text-foreground">Quickstart</p>
        <pre className="mt-3 overflow-x-auto rounded-lg bg-background/80 p-4 font-mono text-[11px] leading-5">
{`curl https://rearvy.com/api/v1/chat/completions \\
  -H "Authorization: Bearer rvy_..." \\
  -H "Content-Type: application/json" \\
  -d '{"model":"rearvy","messages":[{"role":"user","content":"Write a bubble sort in Rust"}]}'`}
        </pre>
        <p className="mt-3 text-xs leading-5 text-muted-foreground">
          Use <code className="rounded bg-muted px-1 py-0.5">rearvy</code> for every request; routing is automatic.
          Check <code className="rounded bg-muted px-1 py-0.5">GET /api/v1/models</code>,{" "}
          <code className="rounded bg-muted px-1 py-0.5">/api/v1/key</code> and{" "}
          <code className="rounded bg-muted px-1 py-0.5">/api/v1/credits</code> from your app.
          Consequential automation runs wait for approval inside Rearvy, direct tool execution is read-only, and knowledge access stays inside your tenant.
        </p>
        <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Available API capabilities">
          {[
            "Streaming chat",
            "Vision",
            "Embeddings",
            "Images",
            "Knowledge",
            "Connectors",
            "Safe tools",
            "Automations",
          ].map((capability) => (
            <Badge key={capability} variant="outline" className="text-[10px] font-normal">
              {capability}
            </Badge>
          ))}
        </div>
      </div>
    </div>
  );
}
