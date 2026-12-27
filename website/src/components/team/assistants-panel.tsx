"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { readResponseJsonRecord } from "@/lib/api/request-body";

type Assistant = {
  id: string;
  name: string | null;
  assigneeIds: string[];
  status: "active" | "archived";
  playbookCount: number;
  conflictCount: number;
  memoryCount: number;
  caps: { monthlyUsd: number | null } | null;
};
type Knowledge = {
  playbooks: Array<{ id: string; title: string; body: string }>;
  conflicts: Array<{ id: string; title: string; body: string }>;
  memory: Array<{ id: string; text: string }>;
};
type Person = { id: string; employeeName: string; role: "owner" | "employee"; status: "active" | "disabled" };

const buttonClass =
  "inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-muted disabled:opacity-60";
const inputClass = "min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm";

/**
 * Each person's assistant. Anyone who uses one can name it ("name me to begin");
 * the business owner can also share, reassign, archive, delete and combine them.
 */
export function AssistantsPanel() {
  const { user } = useAuth();
  const [assistants, setAssistants] = useState<Assistant[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [isOwner, setIsOwner] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState<Record<string, string>>({});
  const [combineTarget, setCombineTarget] = useState("");
  const [combineSource, setCombineSource] = useState("");
  const [undoId, setUndoId] = useState<string | null>(null);
  const [openKnowledge, setOpenKnowledge] = useState<string | null>(null);
  const [knowledge, setKnowledge] = useState<Knowledge | null>(null);
  const [capText, setCapText] = useState<Record<string, string>>({});

  const request = useCallback(
    async (path: string, init?: RequestInit) => {
      if (!user) throw new Error("Sign in first.");
      const token = await user.getIdToken();
      const response = await fetch(path, {
        ...init,
        headers: { ...(init?.headers ?? {}), Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      });
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) {
        const message = typeof payload.error === "string" ? payload.error : "Request failed.";
        throw Object.assign(new Error(message), { status: response.status });
      }
      return payload;
    },
    [user]
  );

  const load = useCallback(async () => {
    setBusy("load");
    try {
      const payload = await request("/api/business-accounts/assistants");
      setAssistants(Array.isArray(payload.items) ? (payload.items as Assistant[]) : []);
      try {
        // Only the owner can read the team; for anyone else this is a 403 and is ignored.
        const team = await request("/api/business-accounts/team");
        setPeople(Array.isArray(team.members) ? (team.members as Person[]) : []);
        setIsOwner(true);
      } catch {
        setIsOwner(false);
      }
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load assistants.");
    } finally {
      setBusy(null);
    }
  }, [request]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  async function act(id: string, body: Record<string, unknown>) {
    setBusy(id);
    setError(null);
    try {
      await request(`/api/business-accounts/assistants/${encodeURIComponent(id)}`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      await load();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "That did not work.");
      setBusy(null);
    }
  }

  async function showKnowledge(id: string) {
    if (openKnowledge === id) {
      setOpenKnowledge(null);
      return;
    }
    setError(null);
    try {
      const payload = await request(`/api/business-accounts/assistants/${encodeURIComponent(id)}`);
      setKnowledge(payload as unknown as Knowledge);
      setOpenKnowledge(id);
    } catch (knowledgeError) {
      setError(knowledgeError instanceof Error ? knowledgeError.message : "Could not load what it learned.");
    }
  }

  async function editKnowledge(id: string, body: Record<string, unknown>) {
    setBusy(id);
    setError(null);
    try {
      await request(`/api/business-accounts/assistants/${encodeURIComponent(id)}`, { method: "POST", body: JSON.stringify(body) });
      const payload = await request(`/api/business-accounts/assistants/${encodeURIComponent(id)}`);
      setKnowledge(payload as unknown as Knowledge);
      await load();
    } catch (editError) {
      setError(editError instanceof Error ? editError.message : "That did not work.");
      setBusy(null);
    }
  }

  async function combine() {
    setBusy("combine");
    setError(null);
    try {
      const payload = await request("/api/business-accounts/assistants/combine", {
        method: "POST",
        body: JSON.stringify({ targetId: combineTarget, sourceId: combineSource }),
      });
      setUndoId(typeof payload.undoSnapshotId === "string" ? payload.undoSnapshotId : null);
      setCombineTarget("");
      setCombineSource("");
      await load();
    } catch (combineError) {
      setError(combineError instanceof Error ? combineError.message : "Could not combine them.");
      setBusy(null);
    }
  }

  async function undoCombine() {
    if (!undoId) return;
    setBusy("combine");
    setError(null);
    try {
      await request("/api/business-accounts/assistants/combine", {
        method: "POST",
        body: JSON.stringify({ undoSnapshotId: undoId }),
      });
      setUndoId(null);
      await load();
    } catch (undoError) {
      setError(undoError instanceof Error ? undoError.message : "Could not undo the combine.");
      setBusy(null);
    }
  }

  const personName = (id: string) => people.find((person) => person.id === id)?.employeeName ?? "someone";
  const activePeople = people.filter((person) => person.status === "active");
  const activeAssistants = (assistants ?? []).filter((assistant) => assistant.status === "active");

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Assistants</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Your assistant learns how you work while it helps you. It always tells people it is an AI.
          </p>
        </div>
        <button className={buttonClass} onClick={() => void load()} disabled={busy !== null} aria-label="Refresh assistants">
          <RefreshCw className="size-3.5" />
        </button>
      </div>

      {error && (
        <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      {undoId && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <span>Combined. You can undo this for 30 days if nothing changes.</span>
          <button className={buttonClass} onClick={() => void undoCombine()} disabled={busy !== null}>
            Undo
          </button>
        </div>
      )}

      <ul className="space-y-4">
        {(assistants ?? []).map((assistant) => (
          <li key={assistant.id} className="space-y-3 rounded-lg border border-border p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">
                    {assistant.name ?? "Rearvy"}
                    {assistant.status === "archived" && <span className="ml-2 text-xs font-normal text-muted-foreground">Archived</span>}
                    {assistant.assigneeIds.length > 1 && <span className="ml-2 text-xs font-normal text-muted-foreground">Shared</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {assistant.playbookCount} playbooks · {assistant.memoryCount} memory notes
                    {assistant.conflictCount > 0 && ` · ${assistant.conflictCount} to review`}
                    {isOwner && ` · used by ${assistant.assigneeIds.map(personName).join(", ")}`}
                  </p>
                </div>
              </div>

            {assistant.status === "active" && (
              <div className="flex flex-wrap items-center gap-2">
                <button className={buttonClass} onClick={() => void showKnowledge(assistant.id)} aria-expanded={openKnowledge === assistant.id}>
                  {openKnowledge === assistant.id ? "Hide what it learned" : "What it learned"}
                </button>
                {isOwner && (
                  <form
                    className="flex items-center gap-1.5"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const text = (capText[assistant.id] ?? "").trim();
                      void act(assistant.id, { action: "setCaps", monthlyUsd: text === "" ? null : Number(text) });
                    }}
                  >
                    <input
                      className="w-24 rounded-md border border-border bg-background px-2 py-1.5 text-xs"
                      inputMode="decimal"
                      value={capText[assistant.id] ?? (assistant.caps?.monthlyUsd ?? "").toString()}
                      onChange={(e) => setCapText((current) => ({ ...current, [assistant.id]: e.target.value }))}
                      placeholder="Limit $"
                      aria-label={`Monthly limit for ${assistant.name}`}
                    />
                    <button type="submit" className={buttonClass} disabled={busy !== null}>
                      Set limit
                    </button>
                  </form>
                )}
              </div>
            )}

            {openKnowledge === assistant.id && knowledge && (
              <div className="space-y-3 rounded-md bg-muted/40 p-3 text-sm">
                {knowledge.conflicts.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-medium">To decide: two versions of the same routine</p>
                    {knowledge.conflicts.map((conflict) => {
                      const current = knowledge.playbooks.find((playbook) => playbook.title.toLowerCase().replace(/\s+/g, " ") === conflict.title.toLowerCase().replace(/\s+/g, " "));
                      return (
                        <div key={conflict.id} className="space-y-1.5 rounded-md border border-border bg-background p-2">
                          <p className="font-medium">{conflict.title}</p>
                          {current && <p className="text-xs text-muted-foreground">Current: {current.body}</p>}
                          <p className="text-xs text-muted-foreground">New: {conflict.body}</p>
                          <div className="flex gap-2">
                            <button className={buttonClass} disabled={busy !== null} onClick={() => void editKnowledge(assistant.id, { action: "resolveConflict", conflictId: conflict.id, keep: "current" })}>
                              Keep current
                            </button>
                            <button className={buttonClass} disabled={busy !== null} onClick={() => void editKnowledge(assistant.id, { action: "resolveConflict", conflictId: conflict.id, keep: "new" })}>
                              Use new
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                <div className="space-y-1.5">
                  <p className="text-xs font-medium">Routines it follows</p>
                  {knowledge.playbooks.map((playbook) => (
                    <div key={playbook.id} className="flex items-start justify-between gap-2 rounded-md border border-border bg-background p-2">
                      <div className="min-w-0">
                        <p className="font-medium">{playbook.title}</p>
                        <p className="text-xs text-muted-foreground">{playbook.body}</p>
                      </div>
                      <button className={buttonClass} disabled={busy !== null} onClick={() => void editKnowledge(assistant.id, { action: "removePlaybook", playbookId: playbook.id })}>
                        Forget
                      </button>
                    </div>
                  ))}
                  {knowledge.playbooks.length === 0 && <p className="text-xs text-muted-foreground">Nothing yet. It learns as you work.</p>}
                </div>
                <div className="space-y-1.5">
                  <p className="text-xs font-medium">What it remembers about how you work</p>
                  {knowledge.memory.map((note) => (
                    <div key={note.id} className="flex items-start justify-between gap-2 rounded-md border border-border bg-background p-2">
                      <p className="text-xs">{note.text}</p>
                      <button className={buttonClass} disabled={busy !== null} onClick={() => void editKnowledge(assistant.id, { action: "removeMemory", noteId: note.id })}>
                        Forget
                      </button>
                    </div>
                  ))}
                  {knowledge.memory.length === 0 && <p className="text-xs text-muted-foreground">Nothing yet.</p>}
                </div>
              </div>
            )}

            {isOwner && assistant.status === "active" && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  className="rounded-md border border-border bg-background px-2 py-1.5 text-xs"
                  value=""
                  aria-label="Share with"
                  onChange={(event) => event.target.value && void act(assistant.id, { action: "share", memberId: event.target.value })}
                  disabled={busy !== null}
                >
                  <option value="">Share with…</option>
                  {activePeople
                    .filter((person) => !assistant.assigneeIds.includes(person.id))
                    .map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.employeeName}
                      </option>
                    ))}
                </select>
                <select
                  className="rounded-md border border-border bg-background px-2 py-1.5 text-xs"
                  value=""
                  aria-label="Reassign to"
                  onChange={(event) =>
                    event.target.value && void act(assistant.id, { action: "reassign", memberIds: [event.target.value] })
                  }
                  disabled={busy !== null}
                >
                  <option value="">Reassign to…</option>
                  {activePeople.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.employeeName}
                    </option>
                  ))}
                </select>
                {assistant.assigneeIds.length > 1 &&
                  assistant.assigneeIds.map((memberId) => (
                    <button
                      key={memberId}
                      className={buttonClass}
                      disabled={busy !== null}
                      onClick={() => void act(assistant.id, { action: "unshare", memberId })}
                    >
                      Remove {personName(memberId)}
                    </button>
                  ))}
                <button className={buttonClass} disabled={busy !== null} onClick={() => void act(assistant.id, { action: "archive" })}>
                  Archive
                </button>
              </div>
            )}

            {isOwner && assistant.status === "archived" && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    className="rounded-md border border-border bg-background px-2 py-1.5 text-xs"
                    value=""
                    aria-label="Restore to"
                    onChange={(event) =>
                      event.target.value && void act(assistant.id, { action: "restore", memberIds: [event.target.value] })
                    }
                    disabled={busy !== null}
                  >
                    <option value="">Restore to…</option>
                    {activePeople.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.employeeName}
                      </option>
                    ))}
                  </select>
                </div>
                <form
                  className="flex gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void act(assistant.id, { action: "delete", confirm: confirmDelete[assistant.id] ?? "" });
                  }}
                >
                  <input
                    className={inputClass}
                    value={confirmDelete[assistant.id] ?? ""}
                    onChange={(event) => setConfirmDelete((current) => ({ ...current, [assistant.id]: event.target.value }))}
                    placeholder={`Type "${assistant.name ?? "delete"}" to delete forever`}
                    aria-label="Type the name to confirm deleting"
                  />
                  <button type="submit" className={buttonClass} disabled={busy !== null}>
                    Delete
                  </button>
                </form>
              </div>
            )}
          </li>
        ))}
        {assistants && assistants.length === 0 && (
          <li className="rounded-lg border border-border px-4 py-6 text-center text-sm text-muted-foreground">
            No assistants yet.
          </li>
        )}
      </ul>

      {isOwner && activeAssistants.length > 1 && (
        <section className="space-y-2 rounded-lg border border-border p-4" aria-label="Combine assistants">
          <h2 className="text-sm font-medium">Combine two assistants</h2>
          <p className="text-xs text-muted-foreground">
            Folds one into the other: playbooks, memory and style merge, and the folded one is archived.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {[
              { label: "Keep", value: combineTarget, set: setCombineTarget },
              { label: "Fold in", value: combineSource, set: setCombineSource },
            ].map((field) => (
              <select
                key={field.label}
                className="rounded-md border border-border bg-background px-2 py-1.5 text-xs"
                value={field.value}
                onChange={(event) => field.set(event.target.value)}
                aria-label={field.label}
              >
                <option value="">{field.label}…</option>
                {activeAssistants.map((assistant) => (
                  <option key={assistant.id} value={assistant.id}>
                    {assistant.name ?? "Unnamed"} ({assistant.assigneeIds.map(personName).join(", ")})
                  </option>
                ))}
              </select>
            ))}
            <button
              className={buttonClass}
              disabled={busy !== null || !combineTarget || !combineSource || combineTarget === combineSource}
              onClick={() => void combine()}
            >
              Combine
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
