"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Brain, Check, Loader2, Pencil, Search, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { MEMORY_UPDATED_EVENT } from "@/lib/memory-events";

type Memory = { id: string; content: string; memory_type?: string; created_at?: string };

function parseMemories(payload: unknown): Memory[] {
  if (!payload || typeof payload !== "object" || !Array.isArray((payload as { memories?: unknown }).memories)) return [];
  return ((payload as { memories: unknown[] }).memories)
    .filter((value): value is Record<string, unknown> => Boolean(value) && typeof value === "object")
    .filter((value) => typeof value.id === "string" && typeof value.content === "string")
    .map((value) => ({
      id: value.id as string,
      content: value.content as string,
      memory_type: typeof value.memory_type === "string" ? value.memory_type : undefined,
      created_at: typeof value.created_at === "string" ? value.created_at : undefined,
    }));
}

/**
 * What Rearvy remembers about you. Add something, search, fix a wording or
 * delete a memory; every change applies to what the assistant knows right away.
 * Text typed in the message box before opening is offered as the new memory.
 */
export function MemoryDialog({
  open,
  onOpenChange,
  initialText = "",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialText?: string;
}) {
  const { user } = useAuth();
  const [memories, setMemories] = useState<Memory[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const request = useCallback(
    async (url: string, init?: RequestInit) => {
      if (!user) throw new Error("Sign in first.");
      const token = await user.getIdToken();
      const response = await fetch(url, {
        ...init,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(init?.headers ?? {}) },
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const message = payload && typeof payload === "object" && typeof (payload as { error?: unknown }).error === "string" ? (payload as { error: string }).error : "That did not work.";
        throw new Error(message);
      }
      return payload;
    },
    [user]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      setMemories(parseMemories(await request("/api/dashboard/memories")));
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [request]);

  useEffect(() => {
    if (!open) return;
    setSearch("");
    setEditingId(null);
    setDraft(initialText.trim());
    void load();
    // Opening is what starts a fresh look; typing in the message box behind it does not.
  }, [open]);

  // The assistant saving a memory in chat shows up here without reopening.
  useEffect(() => {
    if (!open) return;
    const refresh = () => void load();
    window.addEventListener(MEMORY_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(MEMORY_UPDATED_EVENT, refresh);
  }, [open, load]);

  const add = async () => {
    const content = draft.trim();
    if (!content) return;
    setSaving(true);
    try {
      const result = (await request("/api/memories", { method: "POST", body: JSON.stringify({ content }) })) as { created?: boolean } | null;
      toast.success(result?.created === false ? "Already in memory." : "Saved to memory.");
      setDraft("");
      window.dispatchEvent(new CustomEvent(MEMORY_UPDATED_EVENT));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save that memory.");
    } finally {
      setSaving(false);
    }
  };

  const saveEdit = async (id: string) => {
    const content = editText.trim();
    if (!content) return;
    setBusyId(id);
    try {
      await request(`/api/dashboard/memories/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ content }) });
      setMemories((current) => current.map((memory) => (memory.id === id ? { ...memory, content } : memory)));
      setEditingId(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update that memory.");
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (id: string) => {
    setBusyId(id);
    try {
      await request(`/api/dashboard/memories/${encodeURIComponent(id)}`, { method: "DELETE" });
      setMemories((current) => current.filter((memory) => memory.id !== id));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete that memory.");
    } finally {
      setBusyId(null);
    }
  };

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return needle ? memories.filter((memory) => memory.content.toLowerCase().includes(needle)) : memories;
  }, [memories, search]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-4 sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Brain className="h-4 w-4" aria-hidden="true" /> Memory
          </DialogTitle>
          <DialogDescription>What Rearvy remembers about you and your work. Edit or delete anything here.</DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={1000}
            rows={2}
            placeholder="Add something for Rearvy to remember"
            aria-label="New memory"
          />
          <div className="flex justify-end">
            <Button type="button" size="sm" onClick={() => void add()} disabled={saving || !draft.trim()}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Save to memory
            </Button>
          </div>
        </div>

        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search memories"
            aria-label="Search memories"
            className="h-9 w-full rounded-full border border-border bg-background pl-9 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          {loading && memories.length === 0 ? (
            <p className="flex items-center gap-2 px-1 py-3 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </p>
          ) : null}
          {failed ? <p className="px-1 py-3 text-sm text-destructive">Could not load your memories.</p> : null}
          {!loading && !failed && visible.length === 0 ? (
            <p className="px-1 py-3 text-sm text-muted-foreground">{search ? "No memories match." : "Nothing remembered yet."}</p>
          ) : null}
          <ul className="divide-y divide-border/60">
            {visible.map((memory) => (
              <li key={memory.id} className="py-2">
                {editingId === memory.id ? (
                  <div className="space-y-2">
                    <Textarea value={editText} onChange={(event) => setEditText(event.target.value)} maxLength={1000} rows={3} aria-label="Edit memory" />
                    <div className="flex justify-end gap-2">
                      <Button type="button" size="sm" variant="ghost" onClick={() => setEditingId(null)} disabled={busyId === memory.id}>
                        <X className="mr-1 h-3.5 w-3.5" /> Cancel
                      </Button>
                      <Button type="button" size="sm" onClick={() => void saveEdit(memory.id)} disabled={busyId === memory.id || !editText.trim()}>
                        {busyId === memory.id ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Check className="mr-1 h-3.5 w-3.5" />} Save
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="group flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="whitespace-pre-wrap break-words text-sm">{memory.content}</p>
                      {memory.created_at ? <p className="mt-0.5 text-[11px] text-muted-foreground">{new Date(memory.created_at).toLocaleDateString()}</p> : null}
                    </div>
                    <div className="flex shrink-0 gap-1 opacity-60 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        aria-label="Edit memory"
                        onClick={() => {
                          setEditingId(memory.id);
                          setEditText(memory.content);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label="Delete memory" disabled={busyId === memory.id} onClick={() => void remove(memory.id)}>
                        {busyId === memory.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      </DialogContent>
    </Dialog>
  );
}
