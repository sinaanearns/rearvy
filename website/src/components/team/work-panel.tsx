"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { readResponseJsonRecord } from "@/lib/api/request-body";
import { LEVELS, LEVEL_DESCRIPTION, type Ability, type TrustLevel } from "@/lib/assistant-work/autonomy";
import { assessReadiness } from "@/lib/assistant-work/readiness";
import { ROLE_TEMPLATES } from "@/lib/business-accounts/roles";
import { useBusinessRole } from "@/lib/business-accounts/use-business-role";

type Proposal =
  | { ability: "place_call"; to: string; purpose: string; objective: string }
  | { ability: "send_text"; to: string; purpose: string; text: string }
  | { ability: "take_note"; text: string }
  | { ability: "prepare_signature"; document: string; counterparty: string }
  | { ability: "prepare_payment"; payee: string; amountUsd: number; reason: string };

type Task = {
  id: string;
  assistantId: string;
  instruction: string;
  proposal: Proposal;
  summary: string;
  assumptions: string[];
  confidenceScore: number;
  escalation?: string | null;
  origin?: "person" | "assistant";
  approver: "none" | "user" | "owner";
  status: string;
  result: string | null;
  reviewUntil: string | null;
  createdAt: string;
};

type AssistantOption = {
  id: string;
  name: string | null;
  status: string;
  role: { title: string; guidance: string } | null;
  styleSampleCount: number;
  playbookCount?: number;
};

type TrustRow = {
  ability: Ability;
  level: TrustLevel;
  ceiling: TrustLevel;
  ownerOnly: boolean;
  recent: number;
  approvalRate: number | null;
  allowsAutonomy: boolean;
  waitingForOwnerYes: boolean;
};

const ABILITY_LABEL: Record<Ability, string> = {
  place_call: "Phone calls",
  send_text: "Text messages",
  take_note: "Remembering things",
  prepare_signature: "Documents to sign",
  prepare_payment: "Payments",
};

const STATUS_LABEL: Record<string, string> = {
  suggestion: "Suggestion",
  "awaiting-approval": "Waiting for approval",
  "done-awaiting-review": "Done, open for review",
  done: "Done",
  failed: "Did not work",
  rejected: "Rejected",
  cancelled: "Settled",
};

const buttonClass =
  "inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-muted disabled:opacity-60";
const inputClass = "w-full rounded-md border border-border bg-background px-3 py-2 text-sm";

function describe(proposal: Proposal): string {
  switch (proposal.ability) {
    case "place_call":
      return `Call ${proposal.to}: ${proposal.objective}`;
    case "send_text":
      return `Text ${proposal.to}: ${proposal.text}`;
    case "take_note":
      return `Remember: ${proposal.text}`;
    case "prepare_signature":
      return `Prepare "${proposal.document}" with ${proposal.counterparty} for the owner to sign`;
    case "prepare_payment":
      return `Prepare a payment of $${proposal.amountUsd.toFixed(2)} to ${proposal.payee} for the owner to make`;
  }
}

/** The editable part of a proposal, if it has one. */
function editableText(proposal: Proposal): { key: "text" | "objective"; value: string } | null {
  if (proposal.ability === "send_text" || proposal.ability === "take_note") return { key: "text", value: proposal.text };
  if (proposal.ability === "place_call") return { key: "objective", value: proposal.objective };
  return null;
}

/**
 * Work for assistants: ask for something, approve or correct what it prepared,
 * review what it did on its own, and (owner) decide how much it may do alone.
 */
export function WorkPanel() {
  const { user } = useAuth();
  const role = useBusinessRole();
  const [assistants, setAssistants] = useState<AssistantOption[]>([]);
  const [assistantId, setAssistantId] = useState("");
  const [instruction, setInstruction] = useState("");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [trust, setTrust] = useState<TrustRow[]>([]);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [roleChoice, setRoleChoice] = useState("");
  const [roleTitle, setRoleTitle] = useState("");
  const [roleDescription, setRoleDescription] = useState("");
  const [sample, setSample] = useState("");

  const request = useCallback(
    async (path: string, init?: RequestInit) => {
      if (!user) throw new Error("Sign in first.");
      const token = await user.getIdToken();
      const response = await fetch(path, {
        ...init,
        headers: { ...(init?.headers ?? {}), Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      });
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Request failed.");
      return payload;
    },
    [user]
  );

  const load = useCallback(async () => {
    setBusy("load");
    try {
      const people = await request("/api/business-accounts/assistants");
      const list = Array.isArray(people.items) ? (people.items as AssistantOption[]).filter((item) => item.status === "active") : [];
      setAssistants(list);
      setAssistantId((current) => current || list[0]?.id || "");
      const work = await request("/api/business-accounts/work/tasks");
      setTasks(Array.isArray(work.tasks) ? (work.tasks as Task[]) : []);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load the work.");
    } finally {
      setBusy(null);
    }
  }, [request]);

  const loadTrust = useCallback(
    async (id: string) => {
      if (!id) return;
      try {
        const payload = await request(`/api/business-accounts/work/trust?assistantId=${encodeURIComponent(id)}`);
        setTrust(Array.isArray(payload.trust) ? (payload.trust as TrustRow[]) : []);
      } catch {
        setTrust([]);
      }
    },
    [request]
  );

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  useEffect(() => {
    if (user && assistantId) void loadTrust(assistantId);
  }, [user, assistantId, loadTrust]);

  const names = useMemo(() => new Map(assistants.map((a) => [a.id, a.name ?? "Unnamed assistant"])), [assistants]);

  async function act(label: string, path: string, body: Record<string, unknown>, done: string) {
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      await request(path, { method: "POST", body: JSON.stringify(body) });
      setNotice(done);
      await load();
      await loadTrust(assistantId);
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "That did not work.");
      setBusy(null);
    }
  }

  async function ask(event: React.FormEvent) {
    event.preventDefault();
    setBusy("ask");
    setError(null);
    setNotice(null);
    try {
      const payload = await request("/api/business-accounts/work/tasks", { method: "POST", body: JSON.stringify({ assistantId, instruction }) });
      const task = payload.task as Task;
      setInstruction("");
      setNotice(
        task.status === "awaiting-approval"
          ? task.approver === "owner"
            ? "Prepared. The business owner has to approve this one."
            : "Prepared. Check it below and approve it."
          : task.status === "suggestion"
            ? "Suggested. Do it yourself, then tell it whether it got it right."
            : task.status === "failed"
              ? "It tried, but could not do it. See the reason below."
              : "Done."
      );
      await load();
      await loadTrust(assistantId);
    } catch (askError) {
      setError(askError instanceof Error ? askError.message : "That did not work.");
      setBusy(null);
    }
  }

  const decide = (task: Task, body: Record<string, unknown>, done: string) =>
    act(`task-${task.id}`, `/api/business-accounts/work/tasks/${encodeURIComponent(task.id)}`, body, done);

  if (role === null) return null;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold">Work</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Ask your assistant to do something. At first it asks before every step. As you approve its work it earns the
            right to do more by itself, and a mistake takes that back at once. Signing and paying are never done by the
            assistant: it prepares them and the business owner decides.
          </p>
        </div>
        <button className={buttonClass} onClick={() => void load()} disabled={busy !== null} aria-label="Refresh work">
          <RefreshCw className="size-3.5" />
        </button>
      </div>

      {error && (
        <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm" role="status">
          {notice}
        </p>
      )}

      <form onSubmit={ask} className="space-y-2 rounded-lg border border-border p-4" aria-label="Ask an assistant">
        {assistants.length > 1 && (
          <select className={inputClass} value={assistantId} onChange={(e) => setAssistantId(e.target.value)} aria-label="Assistant">
            {assistants.map((assistant) => (
              <option key={assistant.id} value={assistant.id}>
                {assistant.name ?? "Unnamed assistant"}
              </option>
            ))}
          </select>
        )}
        <textarea
          className={`${inputClass} min-h-20`}
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          maxLength={1000}
          placeholder="For example: text Mr Rao on +14155551234 that his order shipped today"
          aria-label="What should the assistant do?"
        />
        <button type="submit" className={buttonClass} disabled={busy !== null || !assistantId || instruction.trim().length < 3}>
          {busy === "ask" ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : null}
          Ask
        </button>
      </form>

      <section aria-label="Tasks" className="space-y-3">
        {tasks.length === 0 && <p className="text-sm text-muted-foreground">Nothing yet.</p>}
        {tasks.map((task) => {
          const editable = editableText(task.proposal);
          const editValue = edits[task.id] ?? editable?.value ?? "";
          const waitingOnOwner = task.status === "awaiting-approval" && task.approver === "owner" && role !== "owner";
          return (
            <article key={task.id} className="space-y-2 rounded-lg border border-border p-4">
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm font-medium">{task.summary}</p>
                <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
                  {STATUS_LABEL[task.status] ?? task.status}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                {names.get(task.assistantId) ?? "Assistant"} · {describe(task.proposal)}
              </p>
              {task.assumptions.length > 0 && (
                <p className="text-xs text-muted-foreground">Assumed: {task.assumptions.join("; ")}</p>
              )}
              <p className="text-xs text-muted-foreground">Sure about this: {Math.round(task.confidenceScore * 100)}%</p>
              {task.origin === "assistant" && (
                <p className="text-xs text-muted-foreground">Started by the assistant from one of its notes.</p>
              )}
              {task.escalation && (
                <p className="text-xs font-medium text-amber-600 dark:text-amber-400">Needs your decision: {task.escalation}</p>
              )}
              {task.result && <p className="text-sm">{task.result}</p>}

              {task.status === "awaiting-approval" && !waitingOnOwner && (
                <div className="space-y-2">
                  {editable && (
                    <textarea
                      className={`${inputClass} min-h-16`}
                      value={editValue}
                      onChange={(e) => setEdits((current) => ({ ...current, [task.id]: e.target.value }))}
                      aria-label="Change the wording before approving"
                    />
                  )}
                  <div className="flex gap-2">
                    <button
                      className={buttonClass}
                      disabled={busy !== null}
                      onClick={() => void decide(task, { action: "approve", edits: editable ? { [editable.key]: editValue } : {} }, "Approved.")}
                    >
                      Approve
                    </button>
                    <button className={buttonClass} disabled={busy !== null} onClick={() => void decide(task, { action: "reject" }, "Rejected.")}>
                      Reject
                    </button>
                  </div>
                </div>
              )}
              {waitingOnOwner && <p className="text-xs text-muted-foreground">Waiting for the business owner to decide.</p>}

              {task.status === "suggestion" && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">You do this yourself. Was the suggestion right?</span>
                  <button className={buttonClass} disabled={busy !== null} onClick={() => void decide(task, { action: "judge", right: true }, "Thanks.")}>
                    Yes
                  </button>
                  <button className={buttonClass} disabled={busy !== null} onClick={() => void decide(task, { action: "judge", right: false }, "Thanks.")}>
                    No
                  </button>
                </div>
              )}

              {task.status === "done-awaiting-review" && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    It did this on its own. Anything not flagged by {task.reviewUntil ? new Date(task.reviewUntil).toLocaleString() : "tomorrow"} counts as fine.
                  </span>
                  <button className={buttonClass} disabled={busy !== null} onClick={() => void decide(task, { action: "confirm" }, "Marked as fine.")}>
                    That was fine
                  </button>
                  <button className={buttonClass} disabled={busy !== null} onClick={() => void decide(task, { action: "flag" }, "Flagged. It will be more careful.")}>
                    That was a mistake
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </section>

      {assistantId && (
        <section aria-label="Job and writing style" className="space-y-3 rounded-lg border border-border p-4">
          <h3 className="text-sm font-medium">Job and writing style</h3>
          {(() => {
            const current = assistants.find((assistant) => assistant.id === assistantId);
            return (
              <p className="text-xs text-muted-foreground">
                {current?.role ? `Its job: ${current.role.title}.` : "It has no specific job yet."}{" "}
                {current && current.styleSampleCount > 0 ? `It has ${current.styleSampleCount} example${current.styleSampleCount === 1 ? "" : "s"} of how you write.` : "Add examples of how you write so its messages sound like you."}
              </p>
            );
          })()}
          {role === "owner" && (
            <div className="space-y-2">
              <select className={inputClass} value={roleChoice} onChange={(e) => setRoleChoice(e.target.value)} aria-label="Job">
                <option value="">Choose a job…</option>
                {Object.entries(ROLE_TEMPLATES).map(([key, template]) => (
                  <option key={key} value={key}>
                    {template.title}
                  </option>
                ))}
                <option value="custom">Describe it myself</option>
              </select>
              {roleChoice === "custom" && (
                <>
                  <input className={inputClass} value={roleTitle} onChange={(e) => setRoleTitle(e.target.value)} maxLength={60} placeholder="Job name, e.g. Dispatch" aria-label="Job name" />
                  <textarea className={`${inputClass} min-h-16`} value={roleDescription} onChange={(e) => setRoleDescription(e.target.value)} maxLength={800} placeholder="What this assistant does and how it should behave" aria-label="Job description" />
                </>
              )}
              <button
                className={buttonClass}
                disabled={busy !== null || !roleChoice || (roleChoice === "custom" && (roleTitle.trim().length < 2 || roleDescription.trim().length < 10))}
                onClick={() =>
                  void act(
                    "role",
                    `/api/business-accounts/assistants/${encodeURIComponent(assistantId)}`,
                    roleChoice === "custom" ? { action: "setRole", title: roleTitle, description: roleDescription } : { action: "setRole", template: roleChoice },
                    "Job saved."
                  )
                }
              >
                Save job
              </button>
            </div>
          )}
          <div className="space-y-2">
            <textarea
              className={`${inputClass} min-h-16`}
              value={sample}
              onChange={(e) => setSample(e.target.value)}
              maxLength={600}
              placeholder="Paste a message you wrote, such as a text or short email to a customer"
              aria-label="An example of how you write"
            />
            <button
              className={buttonClass}
              disabled={busy !== null || sample.trim().length < 10}
              onClick={() => {
                void act("sample", `/api/business-accounts/assistants/${encodeURIComponent(assistantId)}`, { action: "addStyleSample", text: sample }, "Added.");
                setSample("");
              }}
            >
              Add example
            </button>
          </div>
        </section>
      )}

      {trust.length > 0 && (
        <section aria-label="How much it is trusted" className="space-y-3 rounded-lg border border-border p-4">
          <h3 className="text-sm font-medium">How much {names.get(assistantId) ?? "your assistant"} may do alone</h3>
          {(() => {
            const readiness = assessReadiness({ rows: trust, routineCount: assistants.find((option) => option.id === assistantId)?.playbookCount ?? 0 });
            return (
              <div className="space-y-1">
                <p className="text-sm">{readiness.headline}</p>
                <p className="text-xs text-muted-foreground">{readiness.caveat}</p>
              </div>
            );
          })()}
          <ul className="space-y-3">
            {trust.map((row) => (
              <li key={row.ability} className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm">{ABILITY_LABEL[row.ability]}</span>
                  {role === "owner" && !row.ownerOnly ? (
                    <select
                      className="rounded-md border border-border bg-background px-2 py-1 text-xs"
                      value={row.level}
                      disabled={busy !== null}
                      aria-label={`Trust for ${ABILITY_LABEL[row.ability]}`}
                      onChange={(e) =>
                        void act("trust", "/api/business-accounts/work/trust", { assistantId, ability: row.ability, level: e.target.value }, "Saved.")
                      }
                    >
                      {LEVELS.map((level) => (
                        <option key={level} value={level}>
                          {level}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-xs text-muted-foreground">{row.ownerOnly ? "Always decided by the owner" : row.level}</span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {LEVEL_DESCRIPTION[row.level]}
                  {row.approvalRate !== null ? ` People accepted ${Math.round(row.approvalRate * 100)}% of its recent work.` : ""}
                </p>
                {role === "owner" && row.waitingForOwnerYes && (
                  <button
                    className={buttonClass}
                    disabled={busy !== null}
                    onClick={() => void act("trust", "/api/business-accounts/work/trust", { assistantId, ability: row.ability, allowAutonomy: true }, "It may now act alone for this.")}
                  >
                    It has earned acting alone: allow it
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
