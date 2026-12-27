"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SiteLogo } from "@/components/ui/site-logo";
import { getIdToken } from "@/lib/firebase/auth";
import type { ApiKeyHandle, ApiKeyPlacement } from "@/lib/work/api-keys/api-key-vault";

type PlacementKind = ApiKeyPlacement["kind"];

async function authedJson(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const token = await getIdToken();
  if (!token) throw new Error("Sign in to manage your API keys.");
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "That did not work.");
  return payload;
}

function describePlacement(placement: ApiKeyPlacement) {
  if (placement.kind === "bearer") return "Bearer token";
  return placement.kind === "header" ? `Header ${placement.name}` : `Query ?${placement.name}=`;
}

const EMPTY_FORM = { name: "", domain: "", key: "", kind: "bearer" as PlacementKind, paramName: "" };

/**
 * API keys for any service that Rearvy may use on the owner's behalf. Keys are
 * encrypted on the server and never shown again, to the owner or to a model;
 * Rearvy only ever sends a key to the API domain it was saved for.
 */
export function ServiceApiKeys() {
  const { confirm, confirmDialog } = useConfirm();
  const [keys, setKeys] = useState<ApiKeyHandle[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);

  const load = useCallback(async () => {
    try {
      const payload = await authedJson("/api/work/api-keys");
      setKeys(Array.isArray(payload.keys) ? (payload.keys as ApiKeyHandle[]) : []);
    } catch {
      setKeys([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    try {
      const placement =
        form.kind === "bearer" ? { kind: "bearer" } : { kind: form.kind, name: form.paramName.trim() };
      const payload = await authedJson("/api/work/api-keys", {
        method: "POST",
        body: JSON.stringify({ name: form.name, domain: form.domain, key: form.key, placement }),
      });
      const saved = payload.key as ApiKeyHandle;
      setKeys((current) =>
        [...current.filter((entry) => entry.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name))
      );
      setForm(EMPTY_FORM);
      setOpen(false);
      toast.success(`${saved.name} key saved.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save that key.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (key: ApiKeyHandle) => {
    const confirmed = await confirm({
      title: `Delete the ${key.name} key?`,
      description: `Rearvy will no longer be able to call ${key.domain} with it. You can add it again any time.`,
      confirmLabel: "Delete key",
      destructive: true,
    });
    if (!confirmed) return;
    setBusyId(key.id);
    try {
      await authedJson(`/api/work/api-keys/${encodeURIComponent(key.id)}`, { method: "DELETE" });
      setKeys((current) => current.filter((entry) => entry.id !== key.id));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete that key.");
    } finally {
      setBusyId(null);
    }
  };

  const canSave =
    form.name.trim() && form.domain.trim() && form.key.trim() && (form.kind === "bearer" || form.paramName.trim());

  return (
    <div>
      <div className="flex items-center justify-between gap-3 py-2">
        <p className="text-sm text-muted-foreground">
          Keys for any service (OpenAI, Stripe, Notion...) that Rearvy can use for you. The key is never shown again.
        </p>
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)} className="shrink-0 rounded-full">
          <Plus className="h-4 w-4" />
          Add key
        </Button>
      </div>

      {loading ? null : keys.length > 0 ? (
        <ul className="divide-y divide-border/60">
          {keys.map((key) => (
            <li key={key.id} className="flex items-center gap-3 py-3">
              <SiteLogo site={key.domain} name={key.name} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{key.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {key.domain} · {describePlacement(key.placement)} · ••••{key.hint}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={busyId === key.id}
                onClick={() => void remove(key)}
                aria-label={`Delete the ${key.name} key`}
                className="rounded-full"
              >
                {busyId === key.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add an API key</DialogTitle>
            <DialogDescription>
              Rearvy sends this key only to the API address below, and the AI never sees it.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-2">
              <Label htmlFor="api-key-name">Name</Label>
              <Input
                id="api-key-name"
                placeholder="OpenAI"
                value={form.name}
                maxLength={60}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="api-key-domain">API address</Label>
              <Input
                id="api-key-domain"
                placeholder="api.openai.com"
                value={form.domain}
                onChange={(event) => setForm({ ...form, domain: event.target.value })}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="api-key-secret">API key</Label>
              <Input
                id="api-key-secret"
                type="password"
                autoComplete="off"
                data-lpignore="true"
                data-bwignore="true"
                placeholder="Paste the key"
                value={form.key}
                onChange={(event) => setForm({ ...form, key: event.target.value })}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="api-key-kind">How the API expects it</Label>
              <Select
                value={form.kind}
                onValueChange={(value: PlacementKind) => setForm({ ...form, kind: value })}
              >
                <SelectTrigger id="api-key-kind">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="bearer">Authorization: Bearer (most APIs)</SelectItem>
                  <SelectItem value="header">A custom header</SelectItem>
                  <SelectItem value="query">A query parameter</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {form.kind !== "bearer" && (
              <div className="grid gap-2">
                <Label htmlFor="api-key-param">{form.kind === "header" ? "Header name" : "Parameter name"}</Label>
                <Input
                  id="api-key-param"
                  placeholder={form.kind === "header" ? "x-api-key" : "key"}
                  value={form.paramName}
                  onChange={(event) => setForm({ ...form, paramName: event.target.value })}
                />
              </div>
            )}
            <Button className="w-full" onClick={() => void save()} disabled={!canSave || saving}>
              {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <KeyRound className="mr-1.5 h-4 w-4" />}
              Save key
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {confirmDialog}
    </div>
  );
}
