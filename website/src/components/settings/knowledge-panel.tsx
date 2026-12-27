"use client";

import { useCallback, useEffect, useState } from "react";
import { FileText, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useBusinessRole } from "@/lib/business-accounts/use-business-role";
import { getIdToken } from "@/lib/firebase/auth";
import type { Visibility } from "@/lib/tenancy/visibility";

type Doc = {
  id: string;
  title: string;
  sourceIdentifier: string;
  tenantId?: string;
  visibility?: Visibility;
  createdAt: string;
};

const SHARING: Array<{ value: Visibility; label: string; hint: string }> = [
  { value: "owner", label: "Only me", hint: "Only the owner can see it." },
  { value: "staff", label: "My team", hint: "The owner and employees." },
  { value: "public", label: "Anyone", hint: "Also safe to tell clients and the public." },
];

async function authedJson(url: string, init?: RequestInit): Promise<unknown> {
  const token = await getIdToken();
  if (!token) throw new Error("Sign in to manage your knowledge.");
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "That did not work.");
  return payload;
}

/**
 * What Rearvy knows from the documents you added: who each one is shared with, and delete. Changing who a
 * company document is shared with is the owner's alone; a deleted document is gone from every search at once.
 */
export function KnowledgePanel() {
  const role = useBusinessRole();
  const { confirm, confirmDialog } = useConfirm();
  const [docs, setDocs] = useState<Doc[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const payload = await authedJson("/api/knowledge");
      setDocs(Array.isArray(payload) ? (payload as Doc[]) : []);
    } catch {
      setDocs([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const share = async (doc: Doc, visibility: Visibility) => {
    setBusyId(doc.id);
    try {
      await authedJson(`/api/knowledge/${encodeURIComponent(doc.id)}`, { method: "PUT", body: JSON.stringify({ visibility }) });
      setDocs((current) => current.map((entry) => (entry.id === doc.id ? { ...entry, visibility } : entry)));
      toast.success(`${doc.title} is now shared with ${SHARING.find((option) => option.value === visibility)?.label.toLowerCase()}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not change who this is shared with.");
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (doc: Doc) => {
    const confirmed = await confirm({
      title: `Delete ${doc.title}?`,
      description: "Rearvy stops using it right away, and anything it learned from it is switched off. This can't be undone.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!confirmed) return;
    setBusyId(doc.id);
    try {
      const result = (await authedJson(`/api/knowledge/${encodeURIComponent(doc.id)}`, { method: "DELETE" })) as { receipt?: { code?: string } };
      setDocs((current) => current.filter((entry) => entry.id !== doc.id));
      toast.success(result.receipt?.code ? `Deleted. Receipt ${result.receipt.code}.` : "Deleted.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete that document.");
    } finally {
      setBusyId(null);
    }
  };

  if (loading) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />;
  if (docs.length === 0) {
    return <p className="py-2 text-sm text-muted-foreground">No documents yet. Add one in chat and it will show up here.</p>;
  }

  return (
    <div>
      <ul className="divide-y divide-border/60">
        {docs.map((doc) => {
          const company = Boolean(doc.tenantId);
          return (
            <li key={doc.id} className="flex flex-wrap items-center gap-3 py-3">
              <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{doc.title}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {company ? "Company document" : "Only you"} · {doc.sourceIdentifier}
                </p>
              </div>
              {company && role === "owner" ? (
                <Select value={doc.visibility ?? "staff"} onValueChange={(value) => void share(doc, value as Visibility)} disabled={busyId === doc.id}>
                  <SelectTrigger className="w-36 rounded-full" aria-label={`Who can see ${doc.title}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SHARING.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : company ? (
                <span className="text-xs text-muted-foreground">{SHARING.find((option) => option.value === (doc.visibility ?? "staff"))?.label}</span>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={busyId === doc.id}
                onClick={() => void remove(doc)}
                aria-label={`Delete ${doc.title}`}
                className="rounded-full"
              >
                {busyId === doc.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              </Button>
            </li>
          );
        })}
      </ul>
      {confirmDialog}
    </div>
  );
}
