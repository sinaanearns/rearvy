"use client";

import { startVisiblePolling, WORK_REFRESH_EVENT } from "@/lib/visible-polling";

import { useCallback, useEffect, useState } from "react";

import { cn } from "@/lib/utils";
import type { OwnerQuestion } from "@/lib/work/owner-questions/owner-question-store";
import { authFetch, isRecord } from "./slave-api";

// Polled fast only while work is running; questions also arrive on the work-changed event.
const POLL_MS = 20_000;

function readQuestions(payload: Record<string, unknown>): OwnerQuestion[] {
  return Array.isArray(payload.questions)
    ? payload.questions.filter(
        (entry): entry is OwnerQuestion =>
          isRecord(entry) && typeof entry.id === "string" && Array.isArray(entry.options)
      )
    : [];
}

/** Add your own login: the password goes straight to the encrypted vault and is never shown again. */
function LoginForm({
  question,
  onDone,
}: {
  question: OwnerQuestion;
  onDone: () => void;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [authenticator, setAuthenticator] = useState("");
  const [allowAuthenticator, setAllowAuthenticator] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await authFetch("/api/work/logins", {
        method: "POST",
        body: JSON.stringify({
          site: question.site,
          username,
          password,
          questionId: question.id,
          ...(authenticator.trim()
            ? { totpSecret: authenticator.trim(), acknowledgeAuthenticator: allowAuthenticator }
            : {}),
        }),
      });
      setPassword("");
      setAuthenticator("");
      onDone();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save that login.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="mt-2 flex flex-col gap-2 rounded-lg border border-border bg-card p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <p className="text-xs text-muted-foreground">
        Saved encrypted. Your worker signs in with it but can never read the password.
      </p>
      <input
        value={username}
        onChange={(event) => setUsername(event.target.value)}
        autoComplete="off"
        placeholder={`Your ${question.site ?? "site"} username or email`}
        aria-label="Username or email"
        className="h-9 rounded-md border border-border bg-background px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <input
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        type="password"
        autoComplete="new-password"
        placeholder="Password"
        aria-label="Password"
        className="h-9 rounded-md border border-border bg-background px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <input
        value={authenticator}
        onChange={(event) => setAuthenticator(event.target.value)}
        type="password"
        autoComplete="off"
        placeholder="Authenticator secret (optional)"
        aria-label="Authenticator secret, optional"
        className="h-9 rounded-md border border-border bg-background px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {authenticator.trim() ? (
        <label className="flex items-start gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={allowAuthenticator}
            onChange={(event) => setAllowAuthenticator(event.target.checked)}
            className="mt-0.5"
          />
          <span>
            Let my worker type the 6-digit code for this site. Anyone who gets into your Rearvy account could
            then sign in there too, so use it only for sites you are comfortable with.
          </span>
        </label>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={saving || !username.trim() || !password || (Boolean(authenticator.trim()) && !allowAuthenticator)}
        className="h-9 self-start rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      >
        {saving ? "Saving…" : "Save login"}
      </button>
    </form>
  );
}

function Question({
  question,
  busy,
  onAnswer,
  onDismiss,
  onLoginSaved,
}: {
  question: OwnerQuestion;
  busy: boolean;
  onAnswer: (optionId: string) => void;
  onDismiss: () => void;
  onLoginSaved: () => void;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <li className="rounded-xl border border-border bg-card p-3">
      <p className="text-sm font-medium leading-5">{question.title}</p>
      {question.body ? (
        <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-muted-foreground">{question.body}</p>
      ) : null}
      <p className="mt-1 text-[11px] text-muted-foreground">It keeps working on everything else meanwhile.</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {question.options.map((option) => (
          <button
            key={option.id}
            type="button"
            disabled={busy}
            title={option.description}
            onClick={() => onAnswer(option.id)}
            className={cn(
              "h-8 rounded-lg border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
              option.recommended
                ? "border-primary bg-primary text-primary-foreground hover:opacity-90"
                : "border-border hover:bg-foreground/5"
            )}
          >
            {option.label}
            {option.recommended ? " (recommended)" : ""}
          </button>
        ))}
        {question.kind === "login" ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => setAdding((value) => !value)}
            className="h-8 rounded-lg px-2 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            I&apos;ll add the login myself
          </button>
        ) : null}
        <button
          type="button"
          disabled={busy}
          onClick={onDismiss}
          className="h-8 rounded-lg px-2 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Dismiss
        </button>
      </div>
      {adding && question.kind === "login" ? <LoginForm question={question} onDone={onLoginSaved} /> : null}
    </li>
  );
}

/**
 * What this worker has asked you while it carried on working: a site it cannot
 * get into, or something it learned from the replies it got. Answering never
 * restarts anything; the worker simply sees the answer on its next step.
 */
export function SlaveQuestions({ coworkerId, activeWork = false, className }: { coworkerId: string; activeWork?: boolean; className?: string }) {
  const [questions, setQuestions] = useState<OwnerQuestion[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const payload = await authFetch(`/api/work/owner-questions?coworkerId=${encodeURIComponent(coworkerId)}`, { signal });
      if (signal?.aborted) return;
      const nextQuestions = readQuestions(payload);
      setQuestions(nextQuestions);
      return { fingerprint: JSON.stringify(nextQuestions), active: activeWork };
    } catch {
      // A missed poll just shows the previous list; the next one catches up.
    }
  }, [coworkerId, activeWork]);

  useEffect(() => {
    return startVisiblePolling({ intervalMs: POLL_MS, refreshEvent: WORK_REFRESH_EVENT, poll: load });
  }, [load]);

  const respond = async (question: OwnerQuestion, body: Record<string, unknown>) => {
    setBusyId(question.id);
    setError(null);
    try {
      await authFetch(`/api/work/owner-questions/${encodeURIComponent(question.id)}`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      await load();
    } catch (answerError) {
      setError(answerError instanceof Error ? answerError.message : "Could not record your answer.");
    } finally {
      setBusyId(null);
    }
  };

  if (questions.length === 0) return null;
  return (
    <div className={cn("border-t border-border/70 px-4 py-3 sm:px-6", className)}>
      <div className="mx-auto max-w-3xl">
        <ul className="flex flex-col gap-2" aria-label="Questions for you">
          {questions.map((question) => (
            <Question
              key={question.id}
              question={question}
              busy={busyId === question.id}
              onAnswer={(optionId) => void respond(question, { optionId })}
              onDismiss={() => void respond(question, { dismiss: true })}
              onLoginSaved={() => void load()}
            />
          ))}
        </ul>
        {error ? (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
